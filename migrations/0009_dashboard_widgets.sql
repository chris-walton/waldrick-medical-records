-- Dashboard widgets each user chose to show (blood pressure, weight, …), in order.
-- JSON array of { id, type, member_id }; validated by PUT /api/me/dashboard.
-- Null = no widgets yet (widgets are opt-in).
ALTER TABLE users ADD COLUMN dashboard_json TEXT;
