/**
 * Comp Off Management Service
 * 
 * Rules:
 * - User sets a starting available Comp Off balance as of a defined baseline date in Settings.
 * - Holidays and Weekends marked for Comp Off after the asOfDate increment the earned balance (+1 day each).
 * - Exception days marked as "COMP_OFF" after the asOfDate deduct from the balance (-1 day each).
 * - Balance carries forward indefinitely (no expiration).
 * - Full-day only (1.0 day).
 */

/**
 * Build FIFO pairings from applied COMP_OFF dates to their source
 * (startingBalance first, then earliest earnedCompOff date strictly before the applied date).
 */
const buildFifoPairings = (startingBalance, earnedDates, usedDates) => {
  let remainingOpening = Math.max(0, startingBalance);
  let earnedIdx = 0;
  const pairings = {};

  for (const compOffDate of usedDates) {
    if (remainingOpening >= 1) {
      remainingOpening -= 1;
      pairings[compOffDate] = { type: 'OPENING' };
    } else if (earnedIdx < earnedDates.length && earnedDates[earnedIdx] < compOffDate) {
      pairings[compOffDate] = { type: 'EARNED', date: earnedDates[earnedIdx] };
      earnedIdx += 1;
    } else {
      pairings[compOffDate] = { type: 'UNMATCHED' };
    }
  }

  return {
    pairings,
    remainingOpening,
    availableEarnedDates: earnedDates.slice(earnedIdx)
  };
};

/**
 * Calculate Comp Off balances and FIFO pairings based on settings and calendarData
 */
export const calculateCompOffBalances = (compOffSettings = {}, calendarData = {}) => {
  const startingBalance = parseFloat(compOffSettings?.startingBalance) || 0;
  const asOfDateStr = compOffSettings?.asOfDate || '';

  const earnedDates = [];
  const usedDates = [];

  if (calendarData && typeof calendarData === 'object') {
    Object.keys(calendarData).forEach((year) => {
      const yearData = calendarData[year];
      if (!yearData) return;

      Object.keys(yearData).forEach((month) => {
        const monthData = yearData[month];
        if (!monthData) return;

        Object.keys(monthData).forEach((day) => {
          const entry = monthData[day];
          if (!entry) return;

          const dateStr = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;

          // Only events strictly AFTER asOfDate affect the dynamic balance
          if (asOfDateStr && dateStr <= asOfDateStr) {
            return;
          }

          // Check if marked to earn comp off (on Weekend, Holiday, etc.)
          if (entry.earnedCompOff === true) {
            earnedDates.push(dateStr);
          }

          // Check if consumed as Comp Off Exception
          if (entry.status === 'EXCEPTION' && entry.exceptionCategory === 'COMP_OFF') {
            usedDates.push(dateStr);
          }
        });
      });
    });
  }

  earnedDates.sort();
  usedDates.sort();

  const earned = earnedDates.length;
  const used = usedDates.length;
  const available = startingBalance + earned - used;
  const { pairings, remainingOpening, availableEarnedDates } = buildFifoPairings(startingBalance, earnedDates, usedDates);

  return {
    startingBalance,
    asOfDate: asOfDateStr,
    earned,
    used,
    available,
    isExhausted: available <= 0,
    earnedDates,
    usedDates,
    pairings,
    remainingOpening,
    availableEarnedDates
  };
};

/**
 * Check if user can select Comp Off for a specific day (must have an available credit before dayDateStr)
 */
export const canSelectCompOff = (compOffSettings = {}, calendarData = {}, dayDateStr, currentDayData = {}) => {
  const asOfDateStr = compOffSettings?.asOfDate || '';
  const stats = calculateCompOffBalances(compOffSettings, calendarData);

  // If this day is on or before asOfDate, it was already factored into baseline
  if (asOfDateStr && dayDateStr <= asOfDateStr) {
    return true;
  }

  // Already counted as used Comp Off
  if (currentDayData?.status === 'EXCEPTION' && currentDayData?.exceptionCategory === 'COMP_OFF') {
    return true;
  }

  if (stats.available < 1) {
    return false;
  }

  if (!dayDateStr) {
    return true;
  }

  const nextUsedDates = [...stats.usedDates, dayDateStr].sort();
  const { pairings: nextPairings } = buildFifoPairings(stats.startingBalance, stats.earnedDates, nextUsedDates);
  return nextPairings[dayDateStr]?.type !== 'UNMATCHED';
};
