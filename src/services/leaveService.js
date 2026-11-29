/**
 * Leave Management and Tracking Service
 * 
 * Rules:
 * - Quarterly accruals for EL, SL, CL happen on Jan 1, Apr 1, Jul 1, Oct 1.
 * - FL credits yearly on Jan 1 and lapses on December 31 (resets to 0 before January 1 new CY credit).
 * - EL & SL: Carry forward across years, capped at absolute ceiling of 45 days.
 * - CL: Lapses on March 31 (resets to 0 before April 1 new FY credit).
 * - Half-day option (0.5 deduction) available for EL, SL, CL. FL is full day (1.0) only.
 * - Baseline Date: Only leaves taken strictly after the baseline date (date > asOfDate)
 *   are deducted from balances.
 */

export const DEFAULT_LEAVE_ACCRUALS = {
  EL: 4,
  SL: 2.5,
  CL: 1.75,
  FL: 2
};

const resolveAccrual = (value, fallback) => {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const LEAVE_TYPES = {
  EL: {
    code: 'EL',
    name: 'Earned Leave',
    maxCap: 45,
    allowHalfDay: true,
    ruleDescription: 'Carries forward (Max 45 days)'
  },
  SL: {
    code: 'SL',
    name: 'Sick Leave',
    maxCap: 45,
    allowHalfDay: true,
    ruleDescription: 'Carries forward (Max 45 days)'
  },
  CL: {
    code: 'CL',
    name: 'Casual Leave',
    maxCap: null,
    allowHalfDay: true,
    ruleDescription: 'Lapses on March 31'
  },
  FL: {
    code: 'FL',
    name: 'Flexi Leave',
    maxCap: null,
    allowHalfDay: false,
    ruleDescription: 'Lapses on Dec 31 (Full day only)'
  }
};

/**
 * Format a Date object to YYYY-MM-DD
 */
export const formatDateStr = (date) => {
  const y = date.getFullYear();
  const m = (date.getMonth() + 1).toString().padStart(2, '0');
  const d = date.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/**
 * Return a Date representing the last day of the given date's quarter (Mar 31, Jun 30, Sep 30, Dec 31).
 */
export const getEndOfQuarter = (date = new Date()) => {
  const d = date instanceof Date ? date : new Date(date);
  const quarterEndMonth = Math.floor(d.getMonth() / 3) * 3 + 3;
  return new Date(d.getFullYear(), quarterEndMonth, 0);
};

/**
 * Generate all quarter boundaries (Jan 1, Apr 1, Jul 1, Oct 1)
 * occurring strictly after asOfDate up to and including targetDate.
 */
export const getQuarterMilestones = (asOfDateStr, targetDateStr) => {
  const milestones = [];
  if (!asOfDateStr || !targetDateStr || asOfDateStr >= targetDateStr) {
    return milestones;
  }

  const [startYear] = asOfDateStr.split('-').map(Number);
  const [endYear] = targetDateStr.split('-').map(Number);

  for (let year = startYear; year <= endYear; year++) {
    const quarterDates = [
      `${year}-01-01`,
      `${year}-04-01`,
      `${year}-07-01`,
      `${year}-10-01`
    ];

    quarterDates.forEach((qDate) => {
      if (qDate > asOfDateStr && qDate <= targetDateStr) {
        milestones.push(qDate);
      }
    });
  }

  return milestones.sort();
};

/**
 * Calculate the pending and used leave balances
 */
export const calculateLeaveBalances = (settings, calendarData, targetDate = new Date()) => {
  const leaveSettings = settings?.leaveSettings;
  const targetDateStr = typeof targetDate === 'string' ? targetDate : formatDateStr(targetDate);
  const asOfDateStr = leaveSettings?.asOfDate || targetDateStr;

  const startingEL = parseFloat(leaveSettings?.EL?.startingBalance) || 0;
  const startingSL = parseFloat(leaveSettings?.SL?.startingBalance) || 0;
  const startingCL = parseFloat(leaveSettings?.CL?.startingBalance) || 0;
  const startingFL = parseFloat(leaveSettings?.FL?.startingBalance) || 0;

  const accruals = {
    EL: resolveAccrual(leaveSettings?.EL?.quarterlyAccrual, DEFAULT_LEAVE_ACCRUALS.EL),
    SL: resolveAccrual(leaveSettings?.SL?.quarterlyAccrual, DEFAULT_LEAVE_ACCRUALS.SL),
    CL: resolveAccrual(leaveSettings?.CL?.quarterlyAccrual, DEFAULT_LEAVE_ACCRUALS.CL),
    FL: resolveAccrual(leaveSettings?.FL?.quarterlyAccrual, DEFAULT_LEAVE_ACCRUALS.FL)
  };
  const starting = {
    EL: startingEL,
    SL: startingSL,
    CL: startingCL,
    FL: startingFL
  };

  // Build a timeline of all events strictly after asOfDate
  const events = [];
  let totalUsed = { EL: 0, SL: 0, CL: 0, FL: 0 };
  let maxLeaveDateStr = '';

  // 1. Add Leave Usages (track up to targetDateStr for used, and beyond for future overdraw detection)
  if (calendarData) {
    Object.keys(calendarData).forEach((year) => {
      Object.keys(calendarData[year]).forEach((month) => {
        Object.keys(calendarData[year][month]).forEach((day) => {
          const dayEntry = calendarData[year][month][day];
          const dateStr = `${year}-${month}-${day}`;

          const isAfterOrOnAsOf = !asOfDateStr || dateStr >= asOfDateStr;
          if (isAfterOrOnAsOf && dayEntry.status === 'LEAVE') {
            const cat = dayEntry.leaveCategory;
            if (cat && LEAVE_TYPES[cat]) {
              const duration = parseFloat(dayEntry.leaveDuration) || 1.0;
              events.push({
                date: dateStr,
                type: 'LEAVE_TAKEN',
                category: cat,
                duration: duration
              });
              if (!targetDateStr || dateStr <= targetDateStr) {
                totalUsed[cat] += duration;
              }
              if (dateStr > maxLeaveDateStr) {
                maxLeaveDateStr = dateStr;
              }
            }
          }
        });
      });
    });
  }

  // 2. Add Quarter Milestones up to the later of targetDateStr and maxLeaveDateStr
  const maxDateStr = maxLeaveDateStr && (!targetDateStr || maxLeaveDateStr > targetDateStr)
    ? maxLeaveDateStr
    : targetDateStr;
  const quarterMilestones = getQuarterMilestones(asOfDateStr, maxDateStr);
  quarterMilestones.forEach((mDate) => {
    events.push({
      date: mDate,
      type: 'QUARTER_ACCRUAL',
      isJan1: mDate.endsWith('-01-01'),
      isApr1: mDate.endsWith('-04-01')
    });
  });

  // Sort events chronologically. On the same date, process QUARTER_ACCRUAL before LEAVE_TAKEN
  events.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.type === 'QUARTER_ACCRUAL' && b.type !== 'QUARTER_ACCRUAL') return -1;
    if (a.type !== 'QUARTER_ACCRUAL' && b.type === 'QUARTER_ACCRUAL') return 1;
    return 0;
  });

  // 3. Process events chronologically
  const running = {
    EL: Math.min(startingEL, 45),
    SL: Math.min(startingSL, 45),
    CL: startingCL,
    FL: startingFL
  };

  const totalAccrued = { EL: 0, SL: 0, CL: 0, FL: 0 };
  const totalLapsed = { EL: 0, SL: 0, CL: 0, FL: 0 };
  const minFuture = { EL: null, SL: null, CL: null, FL: null };
  let snapshotAtTarget = null;

  events.forEach((ev) => {
    const isFuture = Boolean(targetDateStr && ev.date > targetDateStr);
    if (isFuture && snapshotAtTarget === null) {
      snapshotAtTarget = {
        available: { ...running },
        accrued: { ...totalAccrued },
        lapsed: { ...totalLapsed }
      };
    }

    if (ev.type === 'QUARTER_ACCRUAL') {
      // Lapsing (only positive unused balance lapses; negative overdraws reset to 0 on lapse boundary)
      if (ev.isJan1) {
        if (!isFuture) totalLapsed.FL += Math.max(0, running.FL);
        running.FL = 0;
      }
      if (ev.isApr1) {
        if (!isFuture) totalLapsed.CL += Math.max(0, running.CL);
        running.CL = 0;
      }

      // Accruals
      running.EL = Math.min(running.EL + accruals.EL, 45);
      running.SL = Math.min(running.SL + accruals.SL, 45);
      running.CL += accruals.CL;
      if (ev.isJan1) {
        running.FL += accruals.FL;
      }

      if (!isFuture) {
        totalAccrued.EL += accruals.EL;
        totalAccrued.SL += accruals.SL;
        totalAccrued.CL += accruals.CL;
        if (ev.isJan1) totalAccrued.FL += accruals.FL;
      }
    } else if (ev.type === 'LEAVE_TAKEN') {
      const cat = ev.category;
      running[cat] -= ev.duration;

      if (isFuture) {
        minFuture[cat] = minFuture[cat] === null
          ? running[cat]
          : Math.min(minFuture[cat], running[cat]);
      }
    }
  });

  if (snapshotAtTarget === null) {
    snapshotAtTarget = {
      available: { ...running },
      accrued: { ...totalAccrued },
      lapsed: { ...totalLapsed }
    };
  }

  return Object.keys(LEAVE_TYPES).reduce((acc, code) => {
    acc[code] = {
      starting: starting[code],
      quarterlyAccrual: accruals[code],
      accrued: snapshotAtTarget.accrued[code],
      lapsed: snapshotAtTarget.lapsed[code],
      used: totalUsed[code],
      available: snapshotAtTarget.available[code],
      futureMin: minFuture[code]
    };
    return acc;
  }, {});
};

/**
 * Check if user can select a given leave type and duration on a specific day
 */
export const canSelectLeave = (balances, category, duration, currentDayData, dayDateStr, asOfDateStr) => {
  if (!category || !balances[category]) return true;

  // If the day is strictly before asOfDate, it's historical and doesn't consume balance
  if (asOfDateStr && dayDateStr < asOfDateStr) {
    return true;
  }

  let effectiveAvailable = balances[category].available;

  // If this day is already using this leave category and was deducted, refund its duration for the check
  if (currentDayData?.status === 'LEAVE' && currentDayData?.leaveCategory === category) {
    const currentDuration = parseFloat(currentDayData.leaveDuration) || 1.0;
    effectiveAvailable += currentDuration;
  }

  return effectiveAvailable >= duration;
};
