// Dashboard preferences (D-0137; PRD 16.1). One row per management user: which KPI cards they chose and in what order. The KPI list
// itself is fixed in code (reports/kpis.js).
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });

export const DASHBOARD_PREFERENCES = 'dashboardPreferences';
export const MAX_SELECTED_KPIS = 40;

export const dashboardPreferencesSpec = Object.freeze({
  name: DASHBOARD_PREFERENCES,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['userId', 'selectedKpiIds', 'layout', 'version', 'createdAt', 'updatedAt'],
      properties: {
        userId: bson('objectId'),
        selectedKpiIds: bson('array', { maxItems: MAX_SELECTED_KPIS, items: bson('string', { maxLength: 64 }) }),
        layout: bson('array', {
          maxItems: MAX_SELECTED_KPIS,
          items: {
            bsonType: 'object',
            required: ['kpiId', 'position'],
            properties: { kpiId: bson('string', { maxLength: 64 }), position: bson('int', { minimum: 0, maximum: 999 }) },
          },
        }),
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [{ key: { userId: 1 }, options: { name: 'uniq_user', unique: true } }],
});
export const DASHBOARD_SPECS = Object.freeze([dashboardPreferencesSpec]);
