import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import {
  AiScopeMap,
  AiSettings,
  AiToken,
  AlertItem,
  DashboardWidget,
  Guardianship,
  AppUser,
  AuthConfig,
  DocumentMeta,
  FamilyMember,
  HealthRecord,
  Identity,
  RecordType,
  ScheduleItem,
  Vital,
  VitalKind,
} from './models';

const BASE = '/api';

function params(obj: Record<string, string | undefined | null>): HttpParams {
  let p = new HttpParams();
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null && v !== '') {
      p = p.set(k, v);
    }
  }
  return p;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);

  // --- identity & sign-in ---
  me(): Observable<Identity> {
    return this.http.get<Identity>(`${BASE}/me`);
  }

  dashboardWidgets(): Observable<{ widgets: DashboardWidget[] }> {
    return this.http.get<{ widgets: DashboardWidget[] }>(`${BASE}/me/dashboard`);
  }

  saveDashboardWidgets(widgets: Partial<DashboardWidget>[]): Observable<{ widgets: DashboardWidget[] }> {
    return this.http.put<{ widgets: DashboardWidget[] }>(`${BASE}/me/dashboard`, { widgets });
  }

  authConfig(): Observable<AuthConfig> {
    return this.http.get<AuthConfig>(`${BASE}/auth/config`);
  }

  /** Trades the Supabase access token from the Google redirect for a session cookie. */
  createSession(accessToken: string): Observable<{ email: string; role: string }> {
    return this.http.post<{ email: string; role: string }>(`${BASE}/auth/session`, {
      access_token: accessToken,
    });
  }

  logout(): Observable<{ ok: true }> {
    return this.http.post<{ ok: true }>(`${BASE}/auth/logout`, {});
  }

  // --- users (admin only) ---
  listUsers(): Observable<AppUser[]> {
    return this.http.get<AppUser[]>(`${BASE}/users`);
  }

  inviteUser(body: { email: string; role: string; family_member_id: string | null }): Observable<AppUser> {
    return this.http.post<AppUser>(`${BASE}/users`, body);
  }

  updateUser(
    id: string,
    body: Partial<Pick<AppUser, 'role' | 'family_member_id'>> & { ai_enabled?: boolean },
  ): Observable<AppUser> {
    return this.http.patch<AppUser>(`${BASE}/users/${id}`, body);
  }

  listGuardians(): Observable<Guardianship[]> {
    return this.http.get<Guardianship[]>(`${BASE}/users/guardians`);
  }

  setGuardians(memberId: string, userIds: string[]): Observable<{ ok: true }> {
    return this.http.put<{ ok: true }>(`${BASE}/users/guardians/${memberId}`, { user_ids: userIds });
  }

  removeUser(id: string): Observable<{ ok: true }> {
    return this.http.delete<{ ok: true }>(`${BASE}/users/${id}`);
  }

  // --- family members ---
  listFamily(): Observable<FamilyMember[]> {
    return this.http.get<FamilyMember[]>(`${BASE}/family`);
  }
  getFamilyMember(id: string): Observable<FamilyMember> {
    return this.http.get<FamilyMember>(`${BASE}/family/${id}`);
  }
  createFamilyMember(body: Partial<FamilyMember>): Observable<FamilyMember> {
    return this.http.post<FamilyMember>(`${BASE}/family`, body);
  }
  updateFamilyMember(id: string, body: Partial<FamilyMember>): Observable<FamilyMember> {
    return this.http.patch<FamilyMember>(`${BASE}/family/${id}`, body);
  }
  deleteFamilyMember(id: string): Observable<{ ok: true }> {
    return this.http.delete<{ ok: true }>(`${BASE}/family/${id}`);
  }

  // --- record types ---
  listRecordTypes(): Observable<RecordType[]> {
    return this.http.get<RecordType[]>(`${BASE}/record-types`);
  }
  createRecordType(body: Partial<RecordType>): Observable<RecordType> {
    return this.http.post<RecordType>(`${BASE}/record-types`, body);
  }

  // --- health records ---
  listRecords(opts: { familyMemberId?: string; typeKey?: string } = {}): Observable<HealthRecord[]> {
    return this.http.get<HealthRecord[]>(`${BASE}/records`, {
      params: params({ familyMemberId: opts.familyMemberId, typeKey: opts.typeKey }),
    });
  }
  createRecord(body: Partial<HealthRecord>): Observable<HealthRecord> {
    return this.http.post<HealthRecord>(`${BASE}/records`, body);
  }
  updateRecord(id: string, body: Partial<HealthRecord>): Observable<HealthRecord> {
    return this.http.patch<HealthRecord>(`${BASE}/records/${id}`, body);
  }
  deleteRecord(id: string): Observable<{ ok: true }> {
    return this.http.delete<{ ok: true }>(`${BASE}/records/${id}`);
  }

  // --- schedule ---
  listSchedule(opts: { familyMemberId?: string } = {}): Observable<ScheduleItem[]> {
    return this.http.get<ScheduleItem[]>(`${BASE}/schedule`, {
      params: params({ familyMemberId: opts.familyMemberId }),
    });
  }
  createScheduleItem(body: Partial<ScheduleItem>): Observable<ScheduleItem> {
    return this.http.post<ScheduleItem>(`${BASE}/schedule`, body);
  }
  updateScheduleItem(id: string, body: Partial<ScheduleItem>): Observable<ScheduleItem> {
    return this.http.patch<ScheduleItem>(`${BASE}/schedule/${id}`, body);
  }
  completeScheduleItem(
    id: string,
    body: { event_date?: string; location?: string; provider?: string } = {},
  ): Observable<{ ok: true; record: HealthRecord }> {
    return this.http.post<{ ok: true; record: HealthRecord }>(
      `${BASE}/schedule/${id}/complete`,
      body,
    );
  }
  deleteScheduleItem(id: string): Observable<{ ok: true }> {
    return this.http.delete<{ ok: true }>(`${BASE}/schedule/${id}`);
  }

  // --- documents ---
  listDocuments(opts: { familyMemberId?: string; recordId?: string } = {}): Observable<DocumentMeta[]> {
    return this.http.get<DocumentMeta[]>(`${BASE}/documents`, {
      params: params({ familyMemberId: opts.familyMemberId, recordId: opts.recordId }),
    });
  }
  uploadDocument(
    file: File,
    opts: { familyMemberId?: string; recordId?: string; isPrivate?: boolean },
  ): Observable<DocumentMeta> {
    const form = new FormData();
    form.append('file', file);
    if (opts.isPrivate) form.append('isPrivate', 'true');
    if (opts.familyMemberId) form.append('familyMemberId', opts.familyMemberId);
    if (opts.recordId) form.append('recordId', opts.recordId);
    return this.http.post<DocumentMeta>(`${BASE}/documents`, form);
  }
  documentDownloadUrl(id: string): string {
    return `${BASE}/documents/${id}`;
  }
  setDocumentPrivate(id: string, isPrivate: boolean): Observable<DocumentMeta> {
    return this.http.patch<DocumentMeta>(`${BASE}/documents/${id}`, { is_private: isPrivate });
  }
  deleteDocument(id: string): Observable<{ ok: true }> {
    return this.http.delete<{ ok: true }>(`${BASE}/documents/${id}`);
  }

  // --- vitals (blood pressure, weight) ---
  listVitals(familyMemberId: string, kind?: VitalKind): Observable<Vital[]> {
    return this.http.get<Vital[]>(`${BASE}/vitals`, { params: params({ familyMemberId, kind }) });
  }
  createVital(body: Partial<Vital>): Observable<Vital> {
    return this.http.post<Vital>(`${BASE}/vitals`, body);
  }
  updateVital(id: string, body: Partial<Vital>): Observable<Vital> {
    return this.http.patch<Vital>(`${BASE}/vitals/${id}`, body);
  }
  deleteVital(id: string): Observable<{ ok: true }> {
    return this.http.delete<{ ok: true }>(`${BASE}/vitals/${id}`);
  }

  // --- alerts (manual rows + schedule-derived) ---
  listAlerts(): Observable<AlertItem[]> {
    return this.http.get<AlertItem[]>(`${BASE}/alerts`);
  }
  createAlert(body: Partial<AlertItem>): Observable<AlertItem> {
    return this.http.post<AlertItem>(`${BASE}/alerts`, body);
  }
  updateAlert(id: string, body: Partial<AlertItem>): Observable<AlertItem> {
    return this.http.patch<AlertItem>(`${BASE}/alerts/${id}`, body);
  }
  deleteAlert(id: string): Observable<{ ok: true }> {
    return this.http.delete<{ ok: true }>(`${BASE}/alerts/${id}`);
  }

  // --- AI (MCP server) ---
  aiSettings(): Observable<AiSettings> {
    return this.http.get<AiSettings>(`${BASE}/ai`);
  }
  saveAiScopes(scopes: AiScopeMap): Observable<{ ok: true; scopes: AiScopeMap }> {
    return this.http.put<{ ok: true; scopes: AiScopeMap }>(`${BASE}/ai/scopes`, { scopes });
  }
  createAiToken(label: string): Observable<AiToken> {
    return this.http.post<AiToken>(`${BASE}/ai/tokens`, { label });
  }
  revokeAiToken(id: string): Observable<{ ok: true }> {
    return this.http.delete<{ ok: true }>(`${BASE}/ai/tokens/${id}`);
  }
  disconnectAiApp(id: string): Observable<{ ok: true }> {
    return this.http.delete<{ ok: true }>(`${BASE}/ai/connections/${id}`);
  }
  saveAiShares(memberId: string, grantees: Record<string, AiScopeMap>): Observable<{ ok: true }> {
    return this.http.put<{ ok: true }>(`${BASE}/ai/shares/${memberId}`, { grantees });
  }
}
