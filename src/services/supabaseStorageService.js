import { supabase, isSupabaseConfigured } from './supabaseClient';
import { DEFAULT_LEAVE_ACCRUALS } from './leaveService';

const TABLE_NAME = 'office_hours_data';
const DEFAULT_ID = 'default';

export const getDefaultData = () => ({
  settings: {
    minHoursPerDay: 300,
    minAttendancePercentage: 80,
    trackLeaveBalances: false,
    leaveSettings: {
      asOfDate: new Date().toISOString().split('T')[0],
      EL: { startingBalance: 0, quarterlyAccrual: DEFAULT_LEAVE_ACCRUALS.EL },
      SL: { startingBalance: 0, quarterlyAccrual: DEFAULT_LEAVE_ACCRUALS.SL },
      CL: { startingBalance: 0, quarterlyAccrual: DEFAULT_LEAVE_ACCRUALS.CL },
      FL: { startingBalance: 0, quarterlyAccrual: DEFAULT_LEAVE_ACCRUALS.FL }
    }
  },
  calendarData: {},
});

export const getData = async () => {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured');
  }

  const { data, error } = await supabase
    .from(TABLE_NAME)
    .select('*')
    .eq('id', DEFAULT_ID)
    .single();

  if (error) {
    // PGRST116 is code for "The result contains 0 rows" (i.e. new user)
    // 406 Not Acceptable is also sometimes returned for single() on empty
    if (error.code === 'PGRST116' || error.code === '406') {
      return getDefaultData();
    }
    // For other errors (network, auth, server), throw so we can fallback
    console.warn('Supabase error:', error);
    throw error;
  }

  if (!data) {
    return getDefaultData();
  }
  return data.value;
};

export const saveData = async (value) => {
  if (!isSupabaseConfigured || !supabase) {
    return { success: false, error: new Error('Supabase is not configured') };
  }

  const { error } = await supabase
    .from(TABLE_NAME)
    .upsert({ id: DEFAULT_ID, value });
  if (error) {
    console.error('Error saving to Supabase:', error);
    return { success: false, error };
  }
  return { success: true };
};
