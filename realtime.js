// Realtime DB configuration & hooks for RumbleAid multi-device dispatch
// Plug in your live Supabase or Firebase Realtime DB endpoint here without touching UI components.

export const REALTIME_CONFIG = {
  url: 'https://YOUR_PROJECT.supabase.co',
  anonKey: 'YOUR_SUPABASE_ANON_KEY',
  tables: {
    drivers: 'ambulances',
    dispatches: 'emergencies'
  }
};

export function subscribeDrivers(client, onUpdate) {
  return client
    .channel('drivers-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: REALTIME_CONFIG.tables.drivers }, onUpdate)
    .subscribe();
}

export function subscribeDispatches(client, onUpdate) {
  return client
    .channel('dispatches-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: REALTIME_CONFIG.tables.dispatches }, onUpdate)
    .subscribe();
}

export async function upsertDriverLocation(client, { id, lat, lng, status = 'AVAILABLE' }) {
  return client
    .from(REALTIME_CONFIG.tables.drivers)
    .update({ lat, lng, status, updated_at: new Date().toISOString() })
    .eq('id', id);
}

export async function createDispatch(client, payload) {
  return client
    .from(REALTIME_CONFIG.tables.dispatches)
    .insert(payload)
    .select()
    .single();
}
