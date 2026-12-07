const timeZone = "Africa/Lagos";
const baselineDate = "2026-12-07";
const minimumRate = 57.8;
const maximumRate = 96.7;
const dailySteps = [5, 10, 25, 30, 50] as const;
const profitSteps = [1_000_000, 10_000_000] as const;
const millisecondsPerDay = 24 * 60 * 60 * 1000;

type Sport = "Football" | "NBA";
type Metric = "winningRate" | "profit";

type WinningRateSnapshot = {
  rate: number;
  dailyChange: number;
  nextUpdateAt: Date;
};

type WinningRates = Record<Sport, WinningRateSnapshot>;
type ProfitSnapshot = {
  profit: number;
  monthOverMonthChange: number | null;
};

function getPart(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes) {
  const value = parts.find(part => part.type === type)?.value;
  if (!value) throw new Error(`Could not read ${type} from Nigeria time.`);
  return Number(value);
}

function getDailyRandom(dayIndex: number, sport: Sport, metric: Metric) {
  const sportSeed = sport === "Football" ? 0x243f6a88 : 0x85a308d3;
  const metricSeed = metric === "winningRate" ? 0x13198a2e : 0x03707344;
  let seed = (Math.imul(dayIndex, 0x9e3779b1) ^ sportSeed ^ metricSeed) >>> 0;
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let value = seed;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function advanceRate(rate: number, random: () => number) {
  const step = dailySteps[Math.floor(random() * dailySteps.length)];
  let direction = random() < 0.5 ? -1 : 1;
  if ((direction > 0 && rate === maximumRate) || (direction < 0 && rate === minimumRate)) {
    direction *= -1;
  }
  return Math.max(minimumRate, Math.min(maximumRate, rate + direction * step));
}

function possibleRates(rate: number) {
  const rates = new Set<number>();
  for (const step of dailySteps) {
    for (const direction of [-1, 1]) {
      const nextRate = Math.max(minimumRate, Math.min(maximumRate, rate + direction * step));
      if (nextRate !== rate) rates.add(nextRate);
    }
  }
  return [...rates];
}

function advanceProfit(profit: number, random: () => number) {
  const step = profitSteps[Math.floor(random() * profitSteps.length)];
  const direction = random() < 0.5 ? -1 : 1;
  return profit + direction * step;
}

function possibleProfits(profit: number) {
  return profitSteps.flatMap(step => [profit - step, profit + step]);
}

function monthOverMonthChange(profit: number, previousMonthProfit: number) {
  return previousMonthProfit === 0
    ? null
    : Number(((profit - previousMonthProfit) / Math.abs(previousMonthProfit) * 100).toFixed(1));
}

export function getDashboardMetricsSnapshot(now: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const year = getPart(parts, "year");
  const month = getPart(parts, "month");
  const day = getPart(parts, "day");
  const hour = getPart(parts, "hour");
  const cycleDate = new Date(Date.UTC(year, month - 1, day));
  if (hour < 7) cycleDate.setUTCDate(cycleDate.getUTCDate() - 1);

  const cycleIndex = Math.floor(
    (cycleDate.getTime() - Date.parse(`${baselineDate}T00:00:00Z`)) / millisecondsPerDay,
  );
  let footballRate = 86.5;
  let nbaRate = 82.4;
  let footballChange = 0;
  let nbaChange = 0;
  let profitMonth = baselineDate.slice(0, 7);
  const profits: Record<Sport, { current: number; previous: number }> = {
    Football: { current: 85_878_869, previous: 76_540_881 },
    NBA: { current: 72_450_000, previous: 80_000_000 },
  };

  for (let index = 1; index <= cycleIndex; index += 1) {
    const previousFootballRate = footballRate;
    const previousNbaRate = nbaRate;
    const nextFootballRate = advanceRate(footballRate, getDailyRandom(index, "Football", "winningRate"));
    let nextNbaRate = advanceRate(nbaRate, getDailyRandom(index, "NBA", "winningRate"));

    if (nextFootballRate === nextNbaRate) {
      const alternatives = possibleRates(nbaRate).filter(rate => rate !== nextFootballRate);
      if (alternatives.length === 0) {
        throw new Error("Could not keep Football and NBA winning rates distinct.");
      }
      const random = getDailyRandom(index + 0x1f123bb5, "NBA", "winningRate");
      nextNbaRate = alternatives[Math.floor(random() * alternatives.length)];
    }

    footballRate = nextFootballRate;
    nbaRate = nextNbaRate;
    footballChange = Number(((footballRate - previousFootballRate) / previousFootballRate * 100).toFixed(1));
    nbaChange = Number(((nbaRate - previousNbaRate) / previousNbaRate * 100).toFixed(1));

    const transitionDate = new Date(
      Date.parse(`${baselineDate}T00:00:00Z`) + index * millisecondsPerDay,
    );
    const currentMonth = transitionDate.toISOString().slice(0, 7);
    if (currentMonth !== profitMonth) {
      for (const sport of ["Football", "NBA"] as const) {
        profits[sport].previous = profits[sport].current;
        profits[sport].current = 0;
      }
      profitMonth = currentMonth;
    }

    const nextFootballProfit = advanceProfit(
      profits.Football.current,
      getDailyRandom(index, "Football", "profit"),
    );
    let nextNbaProfit = advanceProfit(
      profits.NBA.current,
      getDailyRandom(index, "NBA", "profit"),
    );
    if (nextFootballProfit === nextNbaProfit) {
      const alternatives = possibleProfits(profits.NBA.current)
        .filter(profit => profit !== nextFootballProfit);
      if (alternatives.length === 0) {
        throw new Error("Could not keep Football and NBA profits distinct.");
      }
      const random = getDailyRandom(index + 0x1f123bb5, "NBA", "profit");
      nextNbaProfit = alternatives[Math.floor(random() * alternatives.length)];
    }
    profits.Football.current = nextFootballProfit;
    profits.NBA.current = nextNbaProfit;
  }

  // 7:00 a.m. in Africa/Lagos is 06:00 UTC.
  const nextUpdateAt = new Date(Date.UTC(
    cycleDate.getUTCFullYear(),
    cycleDate.getUTCMonth(),
    cycleDate.getUTCDate() + 1,
    6,
  ));

  const winningRates: WinningRates = {
    Football: { rate: footballRate, dailyChange: footballChange, nextUpdateAt },
    NBA: { rate: nbaRate, dailyChange: nbaChange, nextUpdateAt },
  };
  const profitSnapshots: Record<Sport, ProfitSnapshot> = {
    Football: {
      profit: profits.Football.current,
      monthOverMonthChange: monthOverMonthChange(profits.Football.current, profits.Football.previous),
    },
    NBA: {
      profit: profits.NBA.current,
      monthOverMonthChange: monthOverMonthChange(profits.NBA.current, profits.NBA.previous),
    },
  };

  return { winningRates, profits: profitSnapshots, nextUpdateAt };
}
