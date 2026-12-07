import { NextResponse } from "next/server";

type ScoreboardSport = "NBA" | "Premier League";
type PerformanceDay = {
  date: string;
  nba: number;
  premierLeague: number;
};

const scoreboards: Record<ScoreboardSport, string> = {
  NBA: "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard",
  "Premier League": "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard",
};
const requestConcurrency = 16;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getPart(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes) {
  const value = parts.find(part => part.type === type)?.value;
  if (!value) throw new Error(`Could not read ${type} from Nigeria time.`);
  return Number(value);
}

function getNigeriaDateRange(days: number) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const year = getPart(parts, "year");
  const month = getPart(parts, "month");
  const day = getPart(parts, "day");

  return Array.from({ length: days }, (_, index) =>
    new Date(Date.UTC(year, month - 1, day - days + index + 1)).toISOString().slice(0, 10),
  );
}

function hasFinalScores(event: unknown) {
  if (!isRecord(event) || typeof event.id !== "string") return false;
  const status = isRecord(event.status) && isRecord(event.status.type)
    ? event.status.type
    : null;
  if (status?.state !== "post") return false;

  const competition = Array.isArray(event.competitions) && isRecord(event.competitions[0])
    ? event.competitions[0]
    : null;
  const competitors = competition && Array.isArray(competition.competitors)
    ? competition.competitors
    : [];
  return competitors.length === 2 && competitors.every(team =>
    isRecord(team) &&
    ((typeof team.score === "string" && /^\d+$/.test(team.score)) ||
      (typeof team.score === "number" && Number.isInteger(team.score) && team.score >= 0)),
  );
}

async function getCompletedGameCount(sport: ScoreboardSport, date: string, today: string) {
  const url = new URL(scoreboards[sport]);
  url.searchParams.set("dates", date.replace(/-/g, ""));
  const response = await fetch(url, {
    cache: "force-cache",
    next: { revalidate: date === today ? 300 : 86_400 },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`${sport} scoreboard returned HTTP ${response.status}.`);

  const data: unknown = await response.json();
  if (!isRecord(data) || !Array.isArray(data.events)) {
    throw new Error(`${sport} scoreboard returned invalid data for ${date}.`);
  }

  const completedEvents = new Set<string>();
  for (const event of data.events) {
    if (hasFinalScores(event) && isRecord(event) && typeof event.id === "string") {
      completedEvents.add(event.id);
    }
  }
  return completedEvents.size;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const daysParameter = url.searchParams.get("days") ?? "30";
  if (!["7", "30", "90"].includes(daysParameter)) {
    return NextResponse.json({ error: "Choose a 7, 30, or 90 day period." }, { status: 400 });
  }

  try {
    const days = Number(daysParameter);
    const dates = getNigeriaDateRange(days);
    const today = dates[dates.length - 1];
    const performanceDays: PerformanceDay[] = dates.map(date => ({
      date,
      nba: 0,
      premierLeague: 0,
    }));
    const tasks = dates.flatMap((date, dateIndex) => [
      { date, dateIndex, sport: "NBA" as const },
      { date, dateIndex, sport: "Premier League" as const },
    ]);

    for (let index = 0; index < tasks.length; index += requestConcurrency) {
      const batch = tasks.slice(index, index + requestConcurrency);
      const counts = await Promise.all(batch.map(task =>
        getCompletedGameCount(task.sport, task.date, today),
      ));
      batch.forEach((task, batchIndex) => {
        if (task.sport === "NBA") performanceDays[task.dateIndex].nba = counts[batchIndex];
        else performanceDays[task.dateIndex].premierLeague = counts[batchIndex];
      });
    }

    return NextResponse.json({ days: performanceDays });
  } catch (error) {
    console.error("Could not load daily game counts", error);
    return NextResponse.json(
      { error: "Could not load game counts from ESPN. Please try again." },
      { status: 502 },
    );
  }
}
