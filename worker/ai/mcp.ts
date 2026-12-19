import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { Hono } from 'hono';
import type { Bindings, Ctx } from '../types';
import { nowIso, uuid } from '../db';
import family from '../routes/family';
import records from '../routes/records';
import vitals from '../routes/vitals';
import schedule from '../routes/schedule';
import alerts from '../routes/alerts';
import documents from '../routes/documents';
import { loadVisible, visibleSql } from '../privacy';
import {
  type Bucket,
  type Level,
  type Principal,
  accessSummary,
  canReadEmergency,
  levelFor,
  loadPrincipal,
  visibleMembers,
} from './access';

/** What OAuth grants and personal tokens carry into ctx.props. */
export interface McpProps {
  userId: string;
  /** OAuth client name or personal-token label, for the activity log. */
  client: string;
}

/** Largest document the AI may fetch. Bigger files are listed but not returned. */
const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;

const SERVER_INSTRUCTIONS = `CorgiCare holds one family's medical records: profiles, health records
(immunizations, medications, allergies, conditions, labs, visits and custom types), vitals (blood
pressure, heart rate, weight), the schedule of what is due, alerts and uploaded documents.
Start with list_family_members: it returns the people you can see and what you may do for each.
Tools take a \`member\` argument, which is a family member's id or name. In an emergency, call
get_emergency_card first. You cannot delete anything; ask the user to do that in the CorgiCare app.
Dates are YYYY-MM-DD; vitals use metric units (kg, cm) and local wall-clock time YYYY-MM-DDTHH:MM.`;

type ToolResult = {
  content: (
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mimeType: string }
    | { type: 'resource'; resource: { uri: string; mimeType: string; blob: string } }
  )[];
  isError?: boolean;
};

class ToolError extends Error {}

function json(value: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

function fail(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

/** Parses data_json so the model sees an object, not an escaped string. */
function expandData<T extends Record<string, unknown>>(row: T): T {
  if (typeof row.data_json === 'string') {
    try {
      return { ...row, data_json: JSON.parse(row.data_json) };
    } catch {
      return row;
    }
  }
  return row;
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

/** Record statuses that mean a medication, condition or allergy no longer applies. */
const PAST_STATUS = /\b(stopp?ed|discontinued|inactive|ended|completed|finished|past|former|resolved|historical|no longer|outgrown|cancel+ed)\b/i;

function isPastStatus(status: unknown): boolean {
  return typeof status === 'string' && PAST_STATUS.test(status);
}

const AREA_LABEL: Record<Bucket, string> = {
  emergency: 'the emergency card',
  profile: 'the profile',
  records: 'health records',
  vitals: 'vitals',
  schedule: 'the schedule and alerts',
  documents: 'documents',
};

/** Builds one McpServer for one request, bound to the caller's permissions. */
function buildServer(p: Principal, env: Bindings, ctx: ExecutionContext): McpServer {
  const server = new McpServer(
    { name: 'corgicare', title: 'CorgiCare', version: '1.0.0' },
    { instructions: SERVER_INSTRUCTIONS },
  );

  /**
   * One activity row per family member touched, so each member's managers see the access.
   * A call that touched no member (or failed) is logged once with no member.
   */
  const log = (tool: string, access: 'read' | 'write', memberIds: (string | null)[], targetId: string | null, ok = true) => {
    const ts = nowIso();
    const ids = memberIds.length ? [...new Set(memberIds)] : [null];
    const insert = env.DB.prepare(
      `INSERT INTO ai_activity (id, user_id, client, tool, family_member_id, access, target_id, ok, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    ctx.waitUntil(
      env.DB.batch(ids.map((id) => insert.bind(uuid(), p.userId, p.client, tool, id, access, targetId, ok ? 1 : 0, ts)))
        .then(() => undefined)
        .catch((e) => console.error('ai_activity insert failed', e)),
    );
  };

  /** Resolves a member by id, exact name or unique first name. */
  const member = (ref: string): { id: string; name: string } => {
    const q = ref.trim().toLowerCase();
    const byId = p.members.find((m) => m.id === ref.trim());
    if (byId) return byId;
    const exact = p.members.filter((m) => m.name.toLowerCase() === q);
    if (exact.length === 1) return exact[0];
    const first = p.members.filter((m) => m.name.toLowerCase().split(/\s+/)[0] === q);
    if (first.length === 1) return first[0];
    throw new ToolError(`No single family member matches "${ref}". Call list_family_members for ids.`);
  };

  const ensure = (m: { id: string; name: string }, bucket: Bucket, need: Level) => {
    if (levelFor(p, m.id, bucket) < need) {
      const verb = need === 2 ? 'change' : 'see';
      throw new ToolError(
        `You don't have permission to ${verb} ${AREA_LABEL[bucket]} for ${m.name}. ` +
          `They (or their guardian) can share it, and you can widen your own AI settings, on the AI page in CorgiCare.`,
      );
    }
  };

  /** Members (by id) where the principal has at least `need` on `bucket`. */
  const allowedIds = (bucket: Bucket, need: Level) =>
    new Set(p.members.filter((m) => levelFor(p, m.id, bucket) >= need).map((m) => m.id));

  /** Family-wide rows (no member) follow the user's own setting. */
  const ownAtLeast = (bucket: Bucket, need: Level) => (p.own[bucket] ?? 0) >= need;

  /** Runs a route as this user, so its private-item filtering applies to the AI too. */
  const asUser = (app: Hono<Ctx>) => {
    const wrapped = new Hono<Ctx>();
    wrapped.use('*', async (c, next) => {
      c.set('userId', p.userId);
      c.set('userEmail', p.email);
      c.set('userRole', 'member');
      await next();
    });
    return wrapped.route('/', app);
  };

  const call = async (app: Hono<Ctx>, method: string, path: string, body?: unknown) => {
    const res = await asUser(app).request(
      path,
      body === undefined
        ? { method }
        : { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } },
      env,
      ctx,
    );
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | unknown[] | null;
    if (!res.ok) {
      const msg = data && !Array.isArray(data) && typeof data.error === 'string' ? data.error : `HTTP ${res.status}`;
      throw new ToolError(msg);
    }
    return data;
  };

  const ownerOf = async (table: 'records' | 'vitals' | 'schedule_items' | 'alerts' | 'documents', id: string) => {
    // Items private to someone this user doesn't manage look missing.
    const row = await loadVisible(env.DB, table, id, p.userId);
    if (!row) throw new ToolError('Not found.');
    return row.family_member_id;
  };

  const memberById = (id: string) => {
    const m = p.members.find((x) => x.id === id);
    if (!m) throw new ToolError('Not found.');
    return m;
  };

  /** Wraps a tool body: turns ToolError into an error result and logs every call. */
  const tool =
    <A>(
      name: string,
      access: 'read' | 'write',
      fn: (args: A) => Promise<{ result: ToolResult; memberId?: string | null; memberIds?: (string | null)[]; targetId?: string | null }>,
    ) =>
    async (args: A): Promise<ToolResult> => {
      try {
        const { result, memberId = null, memberIds, targetId = null } = await fn(args);
        log(name, access, memberIds ?? (memberId ? [memberId] : []), targetId);
        return result;
      } catch (e) {
        log(name, access, [], null, false);
        if (e instanceof ToolError) return fail(e.message);
        console.error(`MCP tool ${name} failed`, e);
        return fail('Something went wrong in CorgiCare. Try again.');
      }
    };

  const memberArg = z.string().describe('Family member id or name (see list_family_members).');
  const RO = { readOnlyHint: true, openWorldHint: false } as const;
  const RW = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

  // --- read tools ---

  server.registerTool(
    'list_family_members',
    {
      title: 'List family members',
      description: 'Family members you can see, with what you may read or write for each.',
      inputSchema: z.object({}),
      annotations: RO,
    },
    tool('list_family_members', 'read', async () => {
      const visible = visibleMembers(p).map((m) => ({
        id: m.id,
        name: m.name,
        is_you: m.id === p.ownMemberId,
        can_make_private: p.managed.has(m.id),
        access: accessSummary(p, m.id),
      }));
      return { result: json({ you: p.email, members: visible }) };
    }),
  );

  server.registerTool(
    'get_emergency_card',
    {
      title: 'Emergency card',
      description:
        'The essentials for an emergency: date of birth, sex, blood type, allergies, medications and conditions. ' +
        'Medications and conditions are split into current and past by their status. Status is free text, so ' +
        'check status and dates before telling anyone a medication is current.',
      inputSchema: z.object({ member: memberArg }),
      annotations: RO,
    },
    tool('get_emergency_card', 'read', async ({ member: ref }: { member: string }) => {
      const m = member(ref);
      if (!canReadEmergency(p, m.id)) ensure(m, 'emergency', 1);
      const visible = visibleSql('r', p.userId);
      const [profile, rows] = await env.DB.batch([
        env.DB.prepare(
          'SELECT name, date_of_birth, sex, blood_type, height_cm FROM family_members WHERE id = ?',
        ).bind(m.id),
        env.DB.prepare(
          `SELECT rt.key AS type, r.title, r.event_date, r.status, r.data_json, r.notes
             FROM records r JOIN record_types rt ON rt.id = r.record_type_id
            WHERE r.family_member_id = ? AND rt.key IN ('allergy', 'medication', 'condition') AND ${visible.sql}
            ORDER BY rt.sort_order, COALESCE(r.event_date, r.created_at) DESC`,
        ).bind(m.id, ...visible.binds),
      ]);
      const list = (rows.results as Record<string, unknown>[]).map(expandData);
      const of = (type: string, past: boolean) =>
        list.filter((r) => r.type === type && isPastStatus(r.status) === past);
      return {
        memberId: m.id,
        result: json({
          ...(profile.results[0] ?? { name: m.name }),
          allergies: list.filter((r) => r.type === 'allergy' && !isPastStatus(r.status)),
          current_medications: of('medication', false),
          past_medications: of('medication', true),
          current_conditions: of('condition', false),
          past_conditions: of('condition', true),
          note: 'Current means no status saying it ended. Confirm with the person or their records when it matters.',
        }),
      };
    }),
  );

  server.registerTool(
    'get_profile',
    {
      title: 'Get profile',
      description: "A family member's profile: date of birth, sex, blood type, relationship, height, waist and notes.",
      inputSchema: z.object({ member: memberArg }),
      annotations: RO,
    },
    tool('get_profile', 'read', async ({ member: ref }: { member: string }) => {
      const m = member(ref);
      ensure(m, 'profile', 1);
      const row = (await call(family, 'GET', `/${m.id}`)) as Record<string, unknown>;
      const { photo_r2_key: _photo, color: _color, ...profile } = row;
      return { memberId: m.id, targetId: m.id, result: json(profile) };
    }),
  );

  server.registerTool(
    'list_record_types',
    {
      title: 'List record types',
      description: 'The kinds of health record CorgiCare tracks (key, label and the extra fields each one has).',
      inputSchema: z.object({}),
      annotations: RO,
    },
    tool('list_record_types', 'read', async () => {
      const { results } = await env.DB.prepare(
        'SELECT key, label, schema_json FROM record_types ORDER BY sort_order, label',
      ).all<{ key: string; label: string; schema_json: string | null }>();
      return {
        result: json(
          results.map((r) => ({ key: r.key, label: r.label, fields: r.schema_json ? JSON.parse(r.schema_json) : [] })),
        ),
      };
    }),
  );

  server.registerTool(
    'list_records',
    {
      title: 'List health records',
      description:
        'Health records for a family member, newest first. Filter by type key (immunization, medication, allergy, condition, lab_result, visit, …).',
      inputSchema: z.object({
        member: memberArg,
        type: z.string().optional().describe('Record type key, e.g. "immunization".'),
      }),
      annotations: RO,
    },
    tool('list_records', 'read', async ({ member: ref, type }: { member: string; type?: string }) => {
      const m = member(ref);
      ensure(m, 'records', 1);
      const qs = new URLSearchParams({ familyMemberId: m.id });
      if (type) qs.set('typeKey', type);
      const rows = (await call(records, 'GET', `/?${qs}`)) as Record<string, unknown>[];
      return { memberId: m.id, result: json(rows.map(expandData)) };
    }),
  );

  server.registerTool(
    'list_vitals',
    {
      title: 'List vitals',
      description:
        'Blood pressure (bp), heart rate (hr) and weight readings for a family member, oldest first. Metric units.',
      inputSchema: z.object({
        member: memberArg,
        kind: z.enum(['bp', 'hr', 'weight']).optional(),
        since: z.string().optional().describe('Only readings on or after this date, YYYY-MM-DD.'),
      }),
      annotations: RO,
    },
    tool('list_vitals', 'read', async ({ member: ref, kind, since }: { member: string; kind?: string; since?: string }) => {
      const m = member(ref);
      ensure(m, 'vitals', 1);
      const qs = new URLSearchParams({ familyMemberId: m.id });
      if (kind) qs.set('kind', kind);
      let rows = (await call(vitals, 'GET', `/?${qs}`)) as { measured_at: string }[];
      if (since) rows = rows.filter((r) => r.measured_at >= since);
      return { memberId: m.id, result: json(rows) };
    }),
  );

  server.registerTool(
    'list_schedule',
    {
      title: 'List schedule',
      description: "What's due: boosters, checkups, refills. Pending items first, soonest due first.",
      inputSchema: z.object({ member: memberArg.optional().describe('Leave out for everyone you can see.') }),
      annotations: RO,
    },
    tool('list_schedule', 'read', async ({ member: ref }: { member?: string }) => {
      if (ref) {
        const m = member(ref);
        ensure(m, 'schedule', 1);
        return { memberId: m.id, result: json(await call(schedule, 'GET', `/?familyMemberId=${encodeURIComponent(m.id)}`)) };
      }
      const allowed = allowedIds('schedule', 1);
      const rows = ((await call(schedule, 'GET', '/')) as { family_member_id: string }[]).filter((r) =>
        allowed.has(r.family_member_id),
      );
      return { memberIds: rows.map((r) => r.family_member_id), result: json(rows) };
    }),
  );

  server.registerTool(
    'list_alerts',
    {
      title: 'List alerts',
      description: 'Active alerts: overdue and upcoming schedule items, plus alerts added by hand.',
      inputSchema: z.object({ member: memberArg.optional().describe('Leave out for everyone you can see.') }),
      annotations: RO,
    },
    tool('list_alerts', 'read', async ({ member: ref }: { member?: string }) => {
      const rows = (await call(alerts, 'GET', '/')) as { family_member_id: string | null }[];
      if (ref) {
        const m = member(ref);
        ensure(m, 'schedule', 1);
        return { memberId: m.id, result: json(rows.filter((r) => r.family_member_id === m.id)) };
      }
      const allowed = allowedIds('schedule', 1);
      const familyWide = ownAtLeast('schedule', 1);
      const visible = rows.filter((r) => (r.family_member_id ? allowed.has(r.family_member_id) : familyWide));
      return {
        memberIds: visible.map((r) => r.family_member_id).filter((id): id is string => !!id),
        result: json(visible),
      };
    }),
  );

  server.registerTool(
    'list_documents',
    {
      title: 'List documents',
      description: 'Uploaded documents (scans, PDFs, images) for a family member. Use get_document to read one.',
      inputSchema: z.object({ member: memberArg }),
      annotations: RO,
    },
    tool('list_documents', 'read', async ({ member: ref }: { member: string }) => {
      const m = member(ref);
      ensure(m, 'documents', 1);
      const rows = (await call(documents, 'GET', `/?familyMemberId=${encodeURIComponent(m.id)}`)) as Record<string, unknown>[];
      return {
        memberId: m.id,
        result: json(rows.map(({ r2_key: _k, ...r }) => r)),
      };
    }),
  );

  server.registerTool(
    'get_document',
    {
      title: 'Get document',
      description: `Returns a document's contents: images as images, PDFs as an embedded file, text as text. Files over ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB are refused.`,
      inputSchema: z.object({ document_id: z.string() }),
      annotations: RO,
    },
    tool('get_document', 'read', async ({ document_id }: { document_id: string }) => {
      if (!(await loadVisible(env.DB, 'documents', document_id, p.userId))) throw new ToolError('Not found.');
      const doc = await env.DB.prepare(
        'SELECT id, family_member_id, r2_key, filename, content_type, size_bytes FROM documents WHERE id = ?',
      )
        .bind(document_id)
        .first<{ id: string; family_member_id: string | null; r2_key: string; filename: string; content_type: string | null; size_bytes: number | null }>();
      if (!doc) throw new ToolError('Not found.');
      if (doc.family_member_id) ensure(memberById(doc.family_member_id), 'documents', 1);
      else if (!ownAtLeast('documents', 1)) throw new ToolError("You don't have permission to see documents.");
      if ((doc.size_bytes ?? 0) > MAX_DOCUMENT_BYTES) {
        throw new ToolError(`${doc.filename} is too large to send (over ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB). Open it in CorgiCare.`);
      }
      const obj = await env.DOCS.get(doc.r2_key);
      if (!obj) throw new ToolError('The file is missing from storage.');
      const bytes = new Uint8Array(await obj.arrayBuffer());
      const type = doc.content_type || 'application/octet-stream';
      const header = { type: 'text' as const, text: `${doc.filename} (${type}, ${bytes.length} bytes)` };
      let body: ToolResult['content'][number];
      if (type.startsWith('image/')) {
        body = { type: 'image', data: toBase64(bytes), mimeType: type };
      } else if (type.startsWith('text/') || type === 'application/json') {
        body = { type: 'text', text: new TextDecoder().decode(bytes) };
      } else {
        body = { type: 'resource', resource: { uri: `corgicare://documents/${doc.id}`, mimeType: type, blob: toBase64(bytes) } };
      }
      return { memberId: doc.family_member_id, targetId: doc.id, result: { content: [header, body] } };
    }),
  );

  // --- write tools (add and edit only; deleting stays in the app) ---

  const privateField = z
    .boolean()
    .optional()
    .describe(
      'true keeps it private: only this person and their guardians can see it, not the rest of the family. ' +
        'Only set it when the user asks, and only for someone they manage (is_you, or a child they look after).',
    );

  const recordFields = {
    title: z.string().describe('e.g. the vaccine, medication, allergen or condition name.'),
    event_date: z.string().optional().describe('YYYY-MM-DD, YYYY-MM or YYYY.'),
    date_precision: z.enum(['day', 'month', 'year']).optional(),
    provider: z.string().optional(),
    location: z.string().optional(),
    status: z.string().optional(),
    data: z.record(z.string(), z.unknown()).optional().describe('Type-specific fields, see list_record_types.'),
    notes: z.string().optional(),
    is_private: privateField,
  };

  const recordBody = (a: Record<string, unknown>) => {
    const { data, member: _m, type: _t, record_id: _r, ...rest } = a;
    return data === undefined ? rest : { ...rest, data_json: data };
  };

  const recordTypeId = async (key: string) => {
    const row = await env.DB.prepare('SELECT id FROM record_types WHERE key = ?').bind(key).first<{ id: string }>();
    if (!row) throw new ToolError(`Unknown record type "${key}". Call list_record_types.`);
    return row.id;
  };

  server.registerTool(
    'add_record',
    {
      title: 'Add health record',
      description: 'Adds a health record (immunization, medication, allergy, condition, lab result, visit, …).',
      inputSchema: z.object({ member: memberArg, type: z.string().describe('Record type key.'), ...recordFields }),
      annotations: RW,
    },
    tool('add_record', 'write', async (a: Record<string, unknown> & { member: string; type: string }) => {
      const m = member(a.member);
      ensure(m, 'records', 2);
      const row = (await call(records, 'POST', '/', {
        ...recordBody(a),
        family_member_id: m.id,
        record_type_id: await recordTypeId(a.type),
      })) as Record<string, unknown>;
      return { memberId: m.id, targetId: row.id as string, result: json(expandData(row)) };
    }),
  );

  server.registerTool(
    'update_record',
    {
      title: 'Update health record',
      description: 'Changes fields on an existing health record. Only the fields you pass are changed.',
      inputSchema: z.object({
        record_id: z.string(),
        type: z.string().optional().describe('New record type key.'),
        ...recordFields,
        title: recordFields.title.optional(),
      }),
      annotations: RW,
    },
    tool('update_record', 'write', async (a: Record<string, unknown> & { record_id: string; type?: string }) => {
      const owner = await ownerOf('records', a.record_id);
      const m = memberById(owner!);
      ensure(m, 'records', 2);
      const body: Record<string, unknown> = recordBody(a);
      if (a.type) body.record_type_id = await recordTypeId(a.type);
      const row = (await call(records, 'PATCH', `/${a.record_id}`, body)) as Record<string, unknown>;
      return { memberId: m.id, targetId: a.record_id, result: json(expandData(row)) };
    }),
  );

  const vitalFields = {
    measured_at: z.string().describe('Local wall-clock time, YYYY-MM-DDTHH:MM.'),
    systolic: z.number().optional().describe('mmHg (bp)'),
    diastolic: z.number().optional().describe('mmHg (bp)'),
    pulse: z.number().optional().describe('Beats per minute (bp or hr)'),
    weight_kg: z.number().optional().describe('Kilograms (weight)'),
    height_cm: z
      .number()
      .optional()
      .describe('Centimetres (weight). Omit to use the profile height (needs profile access); change that with update_profile.'),
    waist_cm: z
      .number()
      .optional()
      .describe('Centimetres (weight). Omit to use the profile waist (needs profile access); change that with update_profile.'),
    notes: z.string().optional(),
    is_private: privateField,
  };

  server.registerTool(
    'add_vital',
    {
      title: 'Log a vital',
      description:
        'Logs a blood pressure (kind bp: systolic + diastolic, optional pulse), heart rate (kind hr: pulse) or weight (kind weight: weight_kg) reading. Convert lb to kg first.',
      inputSchema: z.object({ member: memberArg, kind: z.enum(['bp', 'hr', 'weight']), ...vitalFields }),
      annotations: RW,
    },
    tool('add_vital', 'write', async (a: Record<string, unknown> & { member: string }) => {
      const m = member(a.member);
      ensure(m, 'vitals', 2);
      const { member: _m, ...rest } = a;
      // The API copies omitted height/waist from the profile. Without profile access that
      // would reveal the profile through the created row, so store nothing instead.
      if (rest.kind === 'weight' && levelFor(p, m.id, 'profile') < 1) {
        rest.height_cm ??= null;
        rest.waist_cm ??= null;
      }
      const row = (await call(vitals, 'POST', '/', { ...rest, family_member_id: m.id })) as Record<string, unknown>;
      return { memberId: m.id, targetId: row.id as string, result: json(row) };
    }),
  );

  server.registerTool(
    'update_vital',
    {
      title: 'Update a vital',
      description: 'Corrects an existing vitals reading. Only the fields you pass are changed.',
      inputSchema: z.object({ vital_id: z.string(), ...vitalFields, measured_at: vitalFields.measured_at.optional() }),
      annotations: RW,
    },
    tool('update_vital', 'write', async (a: Record<string, unknown> & { vital_id: string }) => {
      const m = memberById((await ownerOf('vitals', a.vital_id))!);
      ensure(m, 'vitals', 2);
      const { vital_id, ...rest } = a;
      return { memberId: m.id, targetId: vital_id, result: json(await call(vitals, 'PATCH', `/${vital_id}`, rest)) };
    }),
  );

  const scheduleFields = {
    title: z.string(),
    due_date: z.string().optional().describe('YYYY-MM-DD'),
    record_type: z.string().optional().describe('Record type key logged when the item is completed.'),
    recurrence: z.string().optional().describe('Free text or ISO-8601 duration, e.g. P1Y.'),
    notes: z.string().optional(),
    is_private: privateField,
  };

  const scheduleBody = async (a: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const k of ['title', 'due_date', 'recurrence', 'notes', 'status', 'is_private'] as const) {
      if (a[k] !== undefined) out[k] = a[k];
    }
    if (typeof a.record_type === 'string') out.record_type_id = await recordTypeId(a.record_type);
    return out;
  };

  server.registerTool(
    'add_schedule_item',
    {
      title: 'Add to schedule',
      description: 'Adds something that is due: a booster, checkup, refill or follow-up.',
      inputSchema: z.object({ member: memberArg, ...scheduleFields }),
      annotations: RW,
    },
    tool('add_schedule_item', 'write', async (a: Record<string, unknown> & { member: string }) => {
      const m = member(a.member);
      ensure(m, 'schedule', 2);
      const row = (await call(schedule, 'POST', '/', { ...(await scheduleBody(a)), family_member_id: m.id })) as Record<string, unknown>;
      return { memberId: m.id, targetId: row.id as string, result: json(row) };
    }),
  );

  server.registerTool(
    'update_schedule_item',
    {
      title: 'Update schedule item',
      description: 'Changes a schedule item, e.g. a new due date, or status pending / skipped. Use complete_schedule_item to mark it done.',
      inputSchema: z.object({
        schedule_item_id: z.string(),
        ...scheduleFields,
        title: scheduleFields.title.optional(),
        status: z.enum(['pending', 'skipped']).optional(),
      }),
      annotations: RW,
    },
    tool('update_schedule_item', 'write', async (a: Record<string, unknown> & { schedule_item_id: string }) => {
      const m = memberById((await ownerOf('schedule_items', a.schedule_item_id))!);
      ensure(m, 'schedule', 2);
      const body = await scheduleBody(a);
      return { memberId: m.id, targetId: a.schedule_item_id, result: json(await call(schedule, 'PATCH', `/${a.schedule_item_id}`, body)) };
    }),
  );

  server.registerTool(
    'complete_schedule_item',
    {
      title: 'Complete schedule item',
      description: 'Marks a schedule item done and logs the matching health record (needs write access to records too).',
      inputSchema: z.object({
        schedule_item_id: z.string(),
        event_date: z.string().optional().describe('YYYY-MM-DD; defaults to today.'),
        provider: z.string().optional(),
        location: z.string().optional(),
      }),
      annotations: RW,
    },
    tool('complete_schedule_item', 'write', async (a: { schedule_item_id: string; event_date?: string; provider?: string; location?: string }) => {
      const m = memberById((await ownerOf('schedule_items', a.schedule_item_id))!);
      ensure(m, 'schedule', 2);
      ensure(m, 'records', 2);
      const { schedule_item_id, ...body } = a;
      return { memberId: m.id, targetId: schedule_item_id, result: json(await call(schedule, 'POST', `/${schedule_item_id}/complete`, body)) };
    }),
  );

  const alertFields = {
    severity: z.enum(['info', 'warning', 'urgent']).optional(),
    title: z.string(),
    message: z.string().optional(),
    due_date: z.string().optional().describe('YYYY-MM-DD'),
    is_private: privateField,
  };

  server.registerTool(
    'add_alert',
    {
      title: 'Add alert',
      description: 'Adds an alert for a family member, e.g. "Allergy test results due".',
      inputSchema: z.object({ member: memberArg, ...alertFields }),
      annotations: RW,
    },
    tool('add_alert', 'write', async (a: Record<string, unknown> & { member: string }) => {
      const m = member(a.member);
      ensure(m, 'schedule', 2);
      const { member: _m, ...rest } = a;
      const row = (await call(alerts, 'POST', '/', { ...rest, family_member_id: m.id })) as Record<string, unknown>;
      return { memberId: m.id, targetId: row.id as string, result: json(row) };
    }),
  );

  server.registerTool(
    'update_alert',
    {
      title: 'Update alert',
      description: 'Changes an alert added by hand, or resolves / dismisses it. Schedule alerts change with the schedule item.',
      inputSchema: z.object({
        alert_id: z.string(),
        ...alertFields,
        title: alertFields.title.optional(),
        status: z.enum(['active', 'dismissed', 'resolved']).optional(),
      }),
      annotations: RW,
    },
    tool('update_alert', 'write', async (a: Record<string, unknown> & { alert_id: string }) => {
      const owner = await ownerOf('alerts', a.alert_id);
      if (owner) ensure(memberById(owner), 'schedule', 2);
      else if (!ownAtLeast('schedule', 2)) throw new ToolError("You don't have permission to change family-wide alerts.");
      const { alert_id, ...rest } = a;
      return { memberId: owner, targetId: alert_id, result: json(await call(alerts, 'PATCH', `/${alert_id}`, rest)) };
    }),
  );

  server.registerTool(
    'update_profile',
    {
      title: 'Update profile',
      description:
        "Changes a family member's date of birth, sex, blood type, height, waist or notes. " +
        'New weight readings record the current height and waist.',
      inputSchema: z.object({
        member: memberArg,
        date_of_birth: z.string().optional().describe('YYYY-MM-DD'),
        sex: z.string().optional(),
        blood_type: z.string().optional(),
        height_cm: z.number().optional().describe('Centimetres'),
        waist_cm: z.number().optional().describe('Centimetres'),
        notes: z.string().optional(),
      }),
      annotations: RW,
    },
    tool('update_profile', 'write', async (a: Record<string, unknown> & { member: string }) => {
      const m = member(a.member);
      ensure(m, 'profile', 2);
      const { member: _m, ...rest } = a;
      const row = (await call(family, 'PATCH', `/${m.id}`, rest)) as Record<string, unknown>;
      const { photo_r2_key: _p, color: _c, ...profile } = row;
      return { memberId: m.id, targetId: m.id, result: json(profile) };
    }),
  );

  return server;
}

const PRINCIPAL_ERRORS = {
  no_user: 'This CorgiCare account no longer exists.',
  ai_disabled: 'AI access is turned off for this account. Ask a family admin to turn it on in CorgiCare.',
  not_set_up: 'Finish setting up AI on the AI page in CorgiCare first.',
} as const;

const handler = createMcpHandler(
  ({ authInfo }) => {
    const extra = authInfo?.extra as { principal: Principal; env: Bindings; ctx: ExecutionContext };
    return buildServer(extra.principal, extra.env, extra.ctx);
  },
  { onerror: (e) => console.error('MCP error', e) },
);

/** The /mcp endpoint. Runs only after OAuthProvider validated the bearer token. */
export const mcpApiHandler = {
  async fetch(request: Request, env: Bindings, ctx: ExecutionContext & { props?: McpProps }): Promise<Response> {
    const props = ctx.props;
    if (!props?.userId) return Response.json({ error: 'unauthorized' }, { status: 401 });
    const principal = await loadPrincipal(env.DB, props.userId, props.client);
    if (typeof principal === 'string') {
      return Response.json({ error: 'forbidden', error_description: PRINCIPAL_ERRORS[principal] }, { status: 403 });
    }
    return handler.fetch(request, {
      authInfo: {
        token: 'validated',
        clientId: props.client,
        scopes: ['corgicare'],
        extra: { principal, env, ctx },
      },
    });
  },
};
