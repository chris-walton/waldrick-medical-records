-- Height and waist are kept on the member profile and updated as needed. A new weight
-- reading copies the profile's current values into its own height_cm / waist_cm, so each
-- reading keeps the measurements that were current when it was taken.
ALTER TABLE family_members ADD COLUMN waist_cm REAL;

-- Freeze the height each existing weight reading was using, so BMI history doesn't move
-- when the profile height is seeded below or changed later. Before this migration a reading
-- with no height used the profile height, else the newest earlier reading's height.
UPDATE vitals
   SET height_cm = COALESCE(
         (SELECT f.height_cm FROM family_members f WHERE f.id = vitals.family_member_id),
         (SELECT p.height_cm FROM vitals p
           WHERE p.family_member_id = vitals.family_member_id AND p.kind = 'weight'
             AND p.height_cm IS NOT NULL AND p.measured_at < vitals.measured_at
           ORDER BY p.measured_at DESC LIMIT 1))
 WHERE kind = 'weight' AND height_cm IS NULL;

-- Seed the profile from the newest weight reading that recorded each measurement.
UPDATE family_members
   SET waist_cm = (SELECT v.waist_cm FROM vitals v
                    WHERE v.family_member_id = family_members.id AND v.kind = 'weight' AND v.waist_cm IS NOT NULL
                    ORDER BY v.measured_at DESC LIMIT 1);

UPDATE family_members
   SET height_cm = (SELECT v.height_cm FROM vitals v
                     WHERE v.family_member_id = family_members.id AND v.kind = 'weight' AND v.height_cm IS NOT NULL
                     ORDER BY v.measured_at DESC LIMIT 1)
 WHERE height_cm IS NULL;
