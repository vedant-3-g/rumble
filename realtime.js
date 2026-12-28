// Realtime DB configuration & hooks for RumbleAid multi-device dispatch

export const REALTIME_CONFIG = {
  url: 'https://trgqrxnrsfnksyogurkk.supabase.co',
  anonKey: 'sb_publishable_wQkfEgK4VvyCkcekvdyCgQ_n-gFKBmO',
  tables: {
    drivers: 'drivers',
    dispatches: 'dispatches'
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

export async function upsertDriverLocation(
  client,
  { id, unit_label, driver_name = '', driver_phone = '', vehicle_number = '', lat, lng, status = 'available' }
) {
  return client
    .from(REALTIME_CONFIG.tables.drivers)
    .upsert(
      {
        id,
        unit_label: unit_label || id,
        driver_name,
        driver_phone,
        vehicle_number,
        lat,
        lng,
        status,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'id' }
    );
}

export async function assignClosestDriver(
  client,
  {
    p_lat,
    p_lng,
    p_emergency_type,
    p_patient_medical_id = '',
    p_blood_group = '',
    p_allergies = '',
    p_medical_notes = ''
  }
) {
  return client.rpc('assign_closest_driver', {
    p_lat,
    p_lng,
    p_emergency_type,
    p_patient_medical_id,
    p_blood_group,
    p_allergies,
    p_medical_notes
  });
}

export async function createDispatch(client, payload) {
  return client
    .from(REALTIME_CONFIG.tables.dispatches)
    .insert(payload)
    .select()
    .single();
}
