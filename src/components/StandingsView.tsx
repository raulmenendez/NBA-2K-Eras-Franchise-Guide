import { AlertTriangle, Camera, Check, ChevronDown, ChevronUp, Gamepad2, Globe, Images, Loader2, PenLine, Trophy, X } from 'lucide-react';
import { ChangeEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ERA, isCurrentSeason, TEAMS } from '../data/era';
import { useTouch } from '../hooks/useTouch';
import { usePrefs } from '../i18n/PreferencesContext';
import { useMyTeam } from '../myTeam';
import { resolveIdentity, useTeamLook } from '../teamLook';
import { Conference, Division, LeagueLedgerState, SeasonId } from '../types/nba';
import { lineupFor, startingFive, useInjuries, useLineups, useRealSchedule } from '../utils/gameDay';
import { postseasonStart } from '../utils/agenda';
import { lastPlayedDay, placesOf, realPower, RealResult, realTable, simPower } from '../utils/realLeague';
import { useMatchup } from './GameDay';
import { RealGamePage } from './RealGamePage';
import { BracketPhotoSheet } from './BracketPhoto';
import { MyPlayoffs, RealPlayoffs } from './Playoffs';
import { RealNewsStrip, RealPowerPanel, RealResultsPanel, RealStandingsTable, useDayLabel } from './RealLeague';
import { conferencePlaces, hasRealNews, markRealSeen, newGamesSince, placeChanges, readRealSeen, snapshotOf } from '../utils/realNews';
import { Spot, spotsOf } from '../utils/playoffs';
import { isTeamActiveInSeason, teamAlignment } from '../utils/rosterEngine';
import {
  clearSeasonStandings,
  removeStandingsTeam,
  compareWithReal,
  conferenceCuts,
  gamesBehind,
  RealCompare,
  saveStandings,
  sortStandings,
  STANDINGS_TAB_KEY,
  STANDINGS_WORLD_KEY,
  tiedWith,
  useStandings,
  winPct,
  WL,
} from '../utils/standings';
import { readStandingsPhoto, ReadRow, TeamNames } from '../utils/photoOcr';
import { SimPowerPanel, SimResultsPanel } from './SimulatedLeague';
import { DivisionTag, SpotLegend, SpotPlace } from './SpotMark';
import { TeamCrest } from './TeamCrest';

type Mode = 'East' | 'West' | 'Division';
const MODES: Mode[] = ['East', 'West', 'Division'];
const MODE_KEY = 'ui-standings-mode';
/** Your save or the real NBA: both have the same tabs, and switching keeps the one you are on. */
type World = 'mine' | 'real';
type Tab = 'table' | 'results' | 'power' | 'playoffs';
const TABS: Tab[] = ['table', 'results', 'power', 'playoffs'];
const TAB_LABEL: Record<Tab, string> = { table: 'Standings', results: 'Results', power: 'Power', playoffs: 'Playoffs' };
const stored = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
};

export interface SeasonTeam {
  id: string;
  conference: Conference;
  division: Division;
}

export function seasonTeams(season: SeasonId): SeasonTeam[] {
  return TEAMS.filter((t) => isTeamActiveInSeason(t.id, season)).map((t) => ({
    id: t.id,
    ...teamAlignment(t, season),
  }));
}

/** Every name the game may show for each team that season (2K and real names, with and without city). */
export function namesFor(teams: SeasonTeam[], season: SeasonId): TeamNames[] {
  return teams.map(({ id }) => {
    const names = new Set<string>();
    for (const real of [false, true]) {
      const look = resolveIdentity(id, season, real);
      if (!look) continue;
      names.add(look.name);
      names.add(`${look.city} ${look.name}`);
    }
    return { id, names: [...names] };
  });
}

const pct3 = (r: WL) => {
  const p = winPct(r);
  return p >= 1 ? '1.000' : p.toFixed(3).slice(1);
};

function TeamName({ id, season }: { id: string; season: SeasonId }) {
  const { getLook } = useTeamLook();
  const look = getLook(id, season);
  if (!look) return <>{id}</>;
  return (
    <>
      <span className="sm:hidden">{look.name}</span>
      <span className="hidden sm:inline">
        {look.city} {look.name}
      </span>
    </>
  );
}

function Diff({ cmp }: { cmp: RealCompare }) {
  const { t } = usePrefs();
  const d = cmp.diff;
  return (
    <span
      className={`font-bold tabular-nums ${d > 0 ? 'text-emerald-700 dark:text-emerald-400' : d < 0 ? 'text-red-700 dark:text-red-400' : 'text-slate-500'}`}
      title={t('Wins compared with the real team after the same games')}
    >
      {d > 0 ? `+${d}` : d === 0 ? '=' : `−${-d}`}
    </span>
  );
}

interface Row {
  id: string;
  wl: WL;
  cmp: RealCompare | null;
}

function StandingsTable({
  rows,
  season,
  myTeam,
  cuts,
  hasReal,
  spots,
  onEdit,
}: {
  rows: Row[];
  season: SeasonId;
  myTeam: string | null;
  cuts?: { direct: number; playIn?: number };
  hasReal: boolean;
  /** Playoff spot of each team if the season ended now. */
  spots: Record<string, Spot>;
  /** Tapping a team opens its W-L to correct it. */
  onEdit: (teamId: string) => void;
}) {
  const { t } = usePrefs();
  const leader = rows[0]?.wl;
  return (
    <table className="w-full text-[12px] min-[360px]:text-[13px] sm:text-sm tabular-nums">
      <thead>
        <tr className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
          <th className="w-6 py-1.5 text-center font-semibold">#</th>
          <th className="py-1.5 pl-1 text-left font-semibold">{t('Team')}</th>
          <th className="py-1.5 px-1 text-right font-semibold">{t('W-L')}</th>
          <th className="py-1.5 px-1 text-right font-semibold hidden min-[400px]:table-cell">{t('PCT')}</th>
          <th className={`py-1.5 px-1 text-right font-semibold ${hasReal ? 'max-[359px]:hidden' : ''}`}>{t('GB')}</th>
          {hasReal && (
            <>
              <th className="py-1.5 px-1 text-right font-semibold">{t('Real')}</th>
              <th className="py-1.5 pl-1 pr-0.5 text-right font-semibold">±</th>
            </>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => {
          const mine = r.id === myTeam;
          const gb = leader ? gamesBehind(leader, r.wl) : 0;
          const line =
            cuts && (i === cuts.direct || i === cuts.playIn)
              ? i === cuts.direct && cuts.playIn
                ? 'border-t-2 border-dashed border-t-amber-400'
                : 'border-t-2 border-t-slate-400'
              : 'border-t border-slate-100 dark:border-slate-200';
          return (
            <tr
              key={r.id}
              onClick={() => onEdit(r.id)}
              title={t('Tap to correct')}
              className={`${line} cursor-pointer hover:bg-slate-50 ${mine ? 'bg-amber-50 dark:bg-amber-500/10 font-bold' : ''}`}
            >
              <SpotPlace place={i + 1} spot={spots[r.id]} />
              <td className="py-1.5 pl-2">
                <span className="flex items-center gap-2 min-w-0">
                  <TeamCrest teamId={r.id} size="sm" season={season} />
                  <span className={`truncate ${mine ? 'text-slate-900' : 'text-slate-800'}`}>
                    <TeamName id={r.id} season={season} />
                  </span>
                  <DivisionTag spot={spots[r.id]} />
                </span>
              </td>
              <td className="py-1.5 px-1 text-right text-slate-900 whitespace-nowrap">
                {r.wl.w}-{r.wl.l}
              </td>
              <td className="py-1.5 px-1 text-right text-slate-600 hidden min-[400px]:table-cell">{pct3(r.wl)}</td>
              <td className={`py-1.5 px-1 text-right text-slate-600 ${hasReal ? 'max-[359px]:hidden' : ''}`}>{gb ? gb.toFixed(1) : '–'}</td>
              {hasReal && (
                <>
                  <td className="py-1.5 px-1 text-right text-slate-500 font-normal whitespace-nowrap">
                    {r.cmp ? `${r.cmp.real.w}-${r.cmp.real.l}` : '–'}
                  </td>
                  <td className="py-1.5 pl-1 pr-0.5 text-right">{r.cmp ? <Diff cmp={r.cmp} /> : ''}</td>
                </>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * Standings of your save, read from photos of the game (MyNBA › Standings) or typed by hand,
 * by conference or division, next to the real NBA after the same number of games.
 */
export function StandingsView({
  state,
  onSetDay,
  landed = false,
}: {
  state: LeagueLedgerState;
  onSetDay: (day: string) => void;
  /** The app opened here on its own: on the results of your save, whatever you looked at last. */
  landed?: boolean;
}) {
  const { t, lang } = usePrefs();
  const season = state.activeSeason;
  const saved = useStandings(ERA.id, season);
  const real = useRealSchedule(ERA.id, season);
  const { teamId: myTeam } = useMyTeam();
  const teams = useMemo(() => seasonTeams(season), [season]);
  const agendaDay = state.agendaDates?.[season] ?? null;
  // Opens on your team's conference (the playoff race you are in); without a team, the last one you looked at.
  const [mode, setMode] = useState<Mode>(() => {
    const mine = teams.find((x) => x.id === myTeam)?.conference as Mode | undefined;
    return mine ?? MODES.find((m) => m === stored(MODE_KEY)) ?? 'East';
  });
  const pick = (m: Mode) => {
    setMode(m);
    store(MODE_KEY, m);
  };
  const [world, setWorld] = useState<World>(() => (!landed && stored(STANDINGS_WORLD_KEY) === 'real' ? 'real' : 'mine'));
  const [tab, setTab] = useState<Tab>(() => {
    // Your save opens on the bracket once it is in the playoffs.
    if (world === 'mine' && agendaDay && agendaDay >= postseasonStart(season)) return 'playoffs';
    if (landed) return 'results';
    return TABS.find((x) => x === stored(STANDINGS_TAB_KEY)) ?? 'table';
  });
  const pickWorld = (w: World) => {
    setWorld(w);
    store(STANDINGS_WORLD_KEY, w);
  };
  const pickTab = (x: Tab) => {
    setTab(x);
    store(STANDINGS_TAB_KEY, x);
  };
  // Real league at your Agenda day (or the last day with results, when the Agenda is ahead of real life).
  const realDay = useMemo(
    () => (real ? (agendaDay ? lastPlayedDay(real, agendaDay) : null) ?? lastPlayedDay(real) : null),
    [real, agendaDay],
  );
  const realLines = useMemo(() => (real && realDay ? realTable(real, realDay) : null), [real, realDay]);
  const hasRealLeague = Boolean(realLines);
  const news = hasRealNews(ERA.id, season);
  const inReal = world === 'real';
  // Seasons with no real games loaded still have their real bracket.
  const tabs = inReal && !hasRealLeague ? (['playoffs'] as Tab[]) : TABS;
  const shownTab = tabs.includes(tab) ? tab : tabs[0];
  // Real news since your last look: what you had seen when this screen opened; opening it marks
  // everything as seen (the cup's counter clears), the strip and the arrows stay for this visit.
  // When the app opens here on its own, only the real league counts as looking at it.
  const [seenBefore] = useState(readRealSeen);
  const looked = !landed || inReal;
  useEffect(() => {
    if (news && real && looked) markRealSeen(snapshotOf(real, season));
  }, [news, real, season, looked]);
  const latestLines = useMemo(() => (news && real ? realTable(real, lastPlayedDay(real) ?? '') : null), [news, real]);
  const newGames = news && real ? newGamesSince(real, seenBefore) : 0;
  const moves = useMemo(() => (news && real ? placeChanges(conferencePlaces(real, season), seenBefore) : {}), [news, real, season, seenBefore]);
  const m = useMatchup(state, null, onSetDay);
  const { injured } = useInjuries(ERA.id);
  const { lineups } = useLineups(ERA.id);
  // Both power rankings, each showing the place in the other one.
  const ranked = useMemo(() => {
    const ovrs: Record<string, number> = {};
    if (m.data)
      for (const { id } of teams) {
        const five = startingFive(m.rosters[id], m.data, m.ovr, injured, lineupFor(lineups, id, season));
        if (five.length) ovrs[id] = five.reduce((n, p) => n + p.ovr, 0) / five.length;
      }
    return simPower(teams.map((x) => x.id), saved?.rows, ovrs);
  }, [m.data, m.rosters, m.ovr, teams, injured, lineups, season, saved]);
  const realPlaces = useMemo(() => (realLines ? placesOf(realPower(realLines)) : {}), [realLines]);
  const dayLabel = useDayLabel();
  const [sheet, setSheet] = useState<{ files: File[] } | { manual: true; only?: string } | null>(null);
  const [bracketFiles, setBracketFiles] = useState<File[] | null>(null);
  const edit = (id: string) => setSheet({ manual: true, only: id });
  const touch = useTouch();
  const fileInput = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  // A real game opens in place of this screen; going back returns to its day, where you were.
  const [realGame, setRealGame] = useState<RealResult | null>(null);
  const [lastOpened, setLastOpened] = useState<RealResult | null>(null);
  const listScroll = useRef(0);
  const openGame = (g: RealResult) => {
    listScroll.current = window.scrollY;
    setLastOpened(g);
    setRealGame(g);
  };
  useLayoutEffect(() => {
    if (lastOpened) window.scrollTo(0, realGame ? 0 : listScroll.current);
  }, [realGame, lastOpened]);

  const rowsOf = (list: SeasonTeam[]): Row[] =>
    sortStandings(
      list
        .filter((x) => saved?.rows[x.id])
        .map((x) => ({
          id: x.id,
          wl: saved!.rows[x.id],
          cmp: compareWithReal(saved!.rows[x.id], real?.[x.id]),
        })),
    );
  const allRows = rowsOf(teams);
  const hasReal = allRows.some((r) => r.cmp);
  const partial = allRows.some((r) => r.cmp?.partial);
  const compared = allRows.filter((r) => r.cmp);
  const close = compared.filter((r) => Math.abs(r.cmp!.diff) <= 5).length;
  const missing = (list: SeasonTeam[]) => list.filter((x) => !saved?.rows[x.id]);

  const onFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!files.length) return;
    if (shownTab === 'playoffs') setBracketFiles(files);
    else setSheet({ files });
  };

  const divisions: { conference: Conference; division: Division }[] = useMemo(() => {
    const seen = new Map<string, { conference: Conference; division: Division }>();
    for (const x of teams)
      if (!seen.has(x.division))
        seen.set(x.division, {
          conference: x.conference,
          division: x.division,
        });
    return [...seen.values()].sort((a, b) => (a.conference === b.conference ? 0 : a.conference === 'East' ? -1 : 1));
  }, [teams]);

  const updated = saved ? new Date(saved.updated) : null;

  const modeTabs = (
    <div role="tablist" className="flex p-1 rounded-xl bg-slate-100 mb-3">
      {MODES.map((m) => (
        <button
          key={m}
          type="button"
          role="tab"
          aria-selected={mode === m}
          onClick={() => pick(m)}
          className={`flex-1 h-8 rounded-lg text-[13px] font-semibold cursor-pointer ${
            mode === m ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          {t(m)}
        </button>
      ))}
    </div>
  );

  const newBadge = newGames > 0 && (
    <span className="inline-block min-w-[18px] h-[18px] px-[5px] rounded-full bg-[#dc2626] text-[#fff] text-[11px] font-bold leading-[18px] text-center tabular-nums">
      <span aria-hidden="true">{newGames}</span>
      <span className="sr-only">{newGames === 1 ? t('1 new real result') : t('{n} new real results', { n: newGames })}</span>
    </span>
  );
  // Your save (your team's colour) or the real NBA (always blue): everything below belongs to the one picked.
  const worldSwitch = (
    <div role="group" aria-label={t('Your save or the real NBA')} className="grid grid-cols-2 gap-2 mb-3">
      {[
        { real: false, label: t('Your save'), note: t('Simulated'), Icon: Gamepad2, on: 'border-brand-orange bg-brand-orange text-[#fff]' },
        {
          real: true,
          label: t('Real NBA'),
          note: hasRealLeague && realDay ? t('Up to {date}', { date: dayLabel(realDay) }) : season,
          Icon: Globe,
          on: 'border-[#0369a1] bg-[#0369a1] text-[#fff]',
        },
      ].map(({ real: isReal, label, note, Icon, on }) => {
        const active = isReal === inReal;
        return (
          <button
            key={label}
            type="button"
            aria-pressed={active}
            onClick={() => pickWorld(isReal ? 'real' : 'mine')}
            className={`min-w-0 flex items-center gap-2.5 h-14 px-3 rounded-2xl border-2 text-left cursor-pointer active:scale-[0.99] ${
              active ? on : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'
            }`}
          >
            <Icon className="hidden min-[360px]:block w-5 h-5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="flex items-center gap-1.5 text-[14.5px] font-bold">
                <span className="truncate">{label}</span>
                {isReal && !inReal && newBadge}
              </span>
              <span className={`block truncate text-[11.5px] ${active ? '' : 'text-slate-500'}`}>{note}</span>
            </span>
          </button>
        );
      })}
    </div>
  );

  const tabBar = (
    // Fits all the tabs on a 320px phone without scrolling: on phones each tab takes its label's
    // width plus a share of what is left, and on the narrowest the results counter floats over the tab's corner.
    <div role="tablist" className={`flex sm:gap-1 mb-3 border-b ${inReal ? 'border-sky-200 dark:border-sky-500/30' : 'border-slate-200'}`}>
      {tabs.map((v) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={shownTab === v}
          onClick={() => pickTab(v)}
          className={`relative flex-auto sm:flex-none min-w-0 px-0.5 sm:px-3 h-10 -mb-px border-b-2 text-[13px] sm:text-[13.5px] font-semibold cursor-pointer whitespace-nowrap ${
            shownTab !== v
              ? 'border-transparent text-slate-500 hover:text-slate-800'
              : inReal
                ? 'border-[#0369a1] dark:border-sky-400 text-sky-800 dark:text-sky-300'
                : 'border-brand-orange text-slate-900'
          }`}
        >
          {t(TAB_LABEL[v])}
          {inReal && v === 'results' && shownTab !== 'results' && newBadge && (
            <span className="max-[374px]:absolute max-[374px]:-top-0.5 max-[374px]:right-0 min-[375px]:ml-1">{newBadge}</span>
          )}
        </button>
      ))}
    </div>
  );

  const card = 'rounded-2xl border border-slate-200 bg-white px-2.5 sm:px-4 py-2';
  const powerPanel = realLines && (
    <section className={card}>
      <RealPowerPanel table={realLines} season={season} myTeam={myTeam} places={saved ? placesOf(ranked) : {}} />
    </section>
  );
  const realRecords = Object.fromEntries((latestLines ?? realLines ?? []).map((l) => [l.id, l.wl]));
  const resultsPanel = real && (
    <section className={`${card} py-3`}>
      <RealResultsPanel
        schedule={real}
        season={season}
        myTeam={myTeam}
        initialDay={realDay}
        myGames={m.allGames}
        records={realRecords}
        startDay={lastOpened?.day}
        onOpen={openGame}
      />
    </section>
  );
  const playoffProps = {
    season,
    teams,
    rows: saved?.rows,
    realRows: news && latestLines ? Object.fromEntries(latestLines.map((l) => [l.id, l.wl])) : undefined,
    agendaDay,
  };
  const realSpots = spotsOf(teams, realLines ? Object.fromEntries(realLines.map((l) => [l.id, l.wl])) : undefined, season);
  const mySpots = spotsOf(teams, saved?.rows, season);
  const realStandings = realLines && (
    <>
      <RealNewsStrip moves={moves} season={season} myTeam={myTeam} />
      {modeTabs}
      {mode !== 'Division' ? (
        <section className={card}>
          <RealStandingsTable
            lines={realLines.filter((l) => teams.some((x) => x.id === l.id && x.conference === mode))}
            season={season}
            myTeam={myTeam}
            mineRows={saved?.rows}
            cuts={conferenceCuts(season)}
            moves={moves}
            spots={realSpots}
          />
        </section>
      ) : (
        <div className="space-y-3">
          {divisions.map(({ division }) => (
            <section key={division} className={card}>
              <h2 className="font-condensed text-[13px] font-bold uppercase tracking-wider text-slate-500 px-0.5 pt-1">{t(division)}</h2>
              <RealStandingsTable
                lines={realLines.filter((l) => teams.some((x) => x.id === l.id && x.division === division))}
                season={season}
                myTeam={myTeam}
                mineRows={saved?.rows}
                spots={realSpots}
              />
            </section>
          ))}
        </div>
      )}
      <SpotLegend season={season} />
    </>
  );
  const inBracket = shownTab === 'playoffs';
  const sourceLine = hasRealLeague && realDay && (
    <p className="mt-3 px-1 text-[11.5px] leading-snug text-slate-400">
      {t('Real NBA up to {date}', { date: dayLabel(realDay) })}
      {agendaDay && agendaDay > realDay ? ` (${t('your Agenda is ahead of real life')})` : ''}
      {' · '}
      {t('Source: Wikipedia game logs (CC BY-SA 4.0)')}
    </p>
  );

  if (realGame && real) {
    return (
      <RealGamePage
        game={realGame}
        schedule={real}
        season={season}
        myTeam={myTeam}
        games={m.games}
        allGames={m.allGames}
        onSave={m.setGame}
        onBack={() => setRealGame(null)}
      />
    );
  }

  return (
    <div className={inBracket ? 'max-w-5xl' : 'max-w-3xl'}>
      <div className="min-w-0">
      <header className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-slate-500 mb-1 flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5" />
            {t(ERA.name)}
            {!isCurrentSeason(season) && ` · ${season}`}
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900">{t('League')}</h1>
        </div>
        <input ref={fileInput} type="file" accept="image/*" multiple className="hidden" onChange={onFiles} />
        <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={onFiles} />
        {/* Both change your save only. */}
        {!inReal && (
          <div className="shrink-0 flex items-center gap-2">
            {saved && (
              <button
                type="button"
                onClick={() => setSheet({ manual: true })}
                className="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-800 cursor-pointer active:scale-[0.98]"
              >
                <PenLine className="w-4 h-4" />
                <span className="max-[359px]:sr-only">{t('Edit')}</span>
              </button>
            )}
            <button
              type="button"
              // On a phone or tablet the camera opens straight away; on a PC, the files.
              onClick={() => (touch ? camera : fileInput).current?.click()}
              className="shrink-0 inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl bg-brand-orange text-[#fff] text-sm font-bold shadow-sm cursor-pointer active:scale-[0.98]"
            >
              <Camera className="w-4 h-4" />
              {t('Read photo')}
            </button>
            {touch && (
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                aria-label={t('Gallery')}
                title={t('Gallery')}
                className="shrink-0 inline-flex items-center justify-center h-10 w-10 rounded-xl border border-slate-200 bg-white text-slate-800 cursor-pointer active:scale-[0.98]"
              >
                <Images className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </header>

      {worldSwitch}
      {inReal && (
        <div className="-mx-1.5 sm:mx-0 rounded-2xl border border-sky-200 bg-sky-50 dark:border-sky-500/30 dark:bg-sky-500/10 px-1.5 sm:px-3 pt-1 pb-3">
          {tabBar}
          {shownTab === 'table' && realStandings}
          {shownTab === 'playoffs' && <RealPlayoffs {...playoffProps} />}
          {shownTab === 'power' && powerPanel}
          {shownTab === 'results' && resultsPanel}
          {!inBracket && sourceLine}
        </div>
      )}

      {!inReal && tabBar}
      {!inReal && shownTab === 'playoffs' && <MyPlayoffs {...playoffProps} />}
      {!inReal && shownTab === 'power' && (
        <section className={card}>
          <SimPowerPanel ranked={ranked} season={season} myTeam={myTeam} realPlaces={realPlaces} />
        </section>
      )}
      {!inReal && shownTab === 'results' && (
        <section className={`${card} py-3`}>
          <SimResultsPanel
            games={m.games}
            allGames={m.allGames}
            season={season}
            myTeam={myTeam}
            agendaDay={agendaDay}
            schedule={real}
            records={saved?.rows}
            onSave={m.setGame}
          />
        </section>
      )}
      {!inReal && shownTab === 'table' && modeTabs}
      {!inReal && shownTab === 'table' && (!saved ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 text-[13.5px] leading-snug text-slate-700">
          <p className="font-semibold text-slate-900 mb-1.5">{t('Fill in the standings of your save from a photo')}</p>
          <ol className="list-decimal pl-5 space-y-1">
            <li>{t('In your save, open Standings › Team Standings and choose Conference.')}</li>
            <li>{t('Take a photo of the TV. The screen fits about 9 teams: scroll down and take another for the rest.')}</li>
            <li>{t('Tap «Read photo», choose the photos and check what was read before saving.')}</li>
          </ol>
          <p className="mt-2 text-[12.5px] text-slate-500">
            {t('The photo is read on your device and is neither saved nor sent. The first time, the reader is downloaded (about 7 MB).')}
          </p>
          <button
            type="button"
            onClick={() => setSheet({ manual: true })}
            className="mt-3 inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 text-sm font-semibold text-slate-800 cursor-pointer hover:border-slate-400"
          >
            <PenLine className="w-4 h-4" />
            {t('Type it by hand')}
          </button>
        </div>
      ) : (
        <>
          {mode !== 'Division' ? (
            <section className="rounded-2xl border border-slate-200 bg-white px-2.5 sm:px-4 py-2">
              {(() => {
                const list = teams.filter((x) => x.conference === mode);
                const rows = rowsOf(list);
                const gone = missing(list);
                return (
                  <>
                    {rows.length > 0 && (
                      <StandingsTable
                        rows={rows}
                        season={season}
                        myTeam={myTeam}
                        cuts={conferenceCuts(season)}
                        hasReal={hasReal}
                        spots={mySpots}
                        onEdit={edit}
                      />
                    )}
                    <MissingLine ids={gone} season={season} total={list.length} />
                  </>
                );
              })()}
            </section>
          ) : (
            <div className="space-y-3">
              {[...divisions]
                // Divisions you have read come first.
                .sort(
                  (x, y) =>
                    Number(!teams.some((z) => z.division === x.division && saved.rows[z.id])) -
                    Number(!teams.some((z) => z.division === y.division && saved.rows[z.id])),
                )
                .map(({ division }) => {
                  const list = teams.filter((x) => x.division === division);
                  const rows = rowsOf(list);
                  return (
                    <section key={division} className="rounded-2xl border border-slate-200 bg-white px-2.5 sm:px-4 py-2">
                      <h2 className="font-condensed text-[13px] font-bold uppercase tracking-wider text-slate-500 px-0.5 pt-1">
                        {t(division)}
                      </h2>
                      {rows.length > 0 && <StandingsTable rows={rows} season={season} myTeam={myTeam} hasReal={hasReal} spots={mySpots} onEdit={edit} />}
                      <MissingLine ids={missing(list)} season={season} total={list.length} />
                    </section>
                  );
                })}
            </div>
          )}

          <SpotLegend season={season} />
          <p className="mt-2 px-1 text-[12px] leading-snug text-slate-500">
            {hasReal &&
              (partial
                ? t('«Real»: the real team after the same games; real life has played fewer, so ± is scaled to your games.')
                : t('«Real»: the real team after the same number of games. ±: wins above or below it.'))}
            {!hasReal && t('No real results loaded for this season, so there is no comparison.')}{' '}
            {t('Wrong number, or level teams in the wrong order? Tap the team to correct it.')}
          </p>

          {compared.length > 0 && (
            <div className="mt-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-semibold text-slate-900">{t('Like real life')}</div>
                <div className="text-[12.5px] text-slate-500">
                  {t('{n} of {total} teams within 5 wins of the real ones', {
                    n: close,
                    total: compared.length,
                  })}
                </div>
              </div>
              <div className="font-display text-3xl font-extrabold text-slate-900 tabular-nums">
                {Math.round((close / compared.length) * 100)}%
              </div>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2 px-1 text-[12px] text-slate-500">
            {updated && (
              <span>
                {t('Updated {date}', {
                  date: updated.toLocaleDateString(lang === 'es' ? 'es-ES' : 'en-US', { day: 'numeric', month: 'short' }),
                })}
              </span>
            )}
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setSheet({ manual: true })}
              className="font-semibold text-slate-700 underline cursor-pointer"
            >
              {t('Edit by hand')}
            </button>
          </div>
        </>
      ))}
      {!inReal && !inBracket && sourceLine}
      </div>


      {bracketFiles && (
        <BracketPhotoSheet
          season={season}
          teams={teams}
          rows={saved?.rows}
          files={bracketFiles}
          // Not the bracket: it may well be the standings.
          onOther={(files) => {
            setBracketFiles(null);
            setSheet({ files });
          }}
          onClose={() => setBracketFiles(null)}
        />
      )}
      {sheet && (
        <ReviewSheet
          season={season}
          teams={teams}
          saved={saved?.rows ?? {}}
          files={'files' in sheet ? sheet.files : []}
          manual={'manual' in sheet}
          only={'only' in sheet ? sheet.only : undefined}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}

function MissingLine({ ids, season, total }: { ids: SeasonTeam[]; season: SeasonId; total: number }) {
  const { t } = usePrefs();
  const { getLook } = useTeamLook();
  if (!ids.length) return null;
  const names = ids.map((x) => getLook(x.id, season)?.name ?? x.id).join(', ');
  return (
    <p className="py-2 px-0.5 text-[12px] text-slate-500 border-t border-slate-100 dark:border-slate-200 first:border-t-0">
      {ids.length === total ? t('No data yet: read a photo of this table.') : t('Not read yet: {teams}.', { teams: names })}
    </p>
  );
}

/* ------------------------------------------------------------------ */
/* Review what was read (or type it by hand) before saving              */
/* ------------------------------------------------------------------ */

export interface EditRow {
  id: string;
  w: string;
  l: string;
  read?: ReadRow;
  /** Where each photo shows it: number of the photo and place from the top. */
  seen?: { photo: number; at: number }[];
}

/** The teams of each photo from top to bottom: level teams are saved in that order. */
export function photoLists(rows: EditRow[]): string[][] {
  const lists: { id: string; at: number }[][] = [];
  for (const r of rows) for (const { photo, at } of r.seen ?? []) (lists[photo] ??= []).push({ id: r.id, at });
  return lists.filter(Boolean).map((l) => l.sort((a, b) => a.at - b.at).map((x) => x.id));
}

/** Adds the teams a photo read to the rows to check. */
export function mergeReadRows(prev: EditRow[], read: ReadRow[], manual = false): EditRow[] {
  const next = [...prev];
  const photo = Math.max(-1, ...prev.flatMap((r) => (r.seen ?? []).map((s) => s.photo))) + 1;
  for (const [place, r] of read.entries()) {
    const row: EditRow = {
      id: r.teamId,
      w: String(r.wl.w),
      l: String(r.wl.l),
      read: r,
    };
    const at = next.findIndex((x) => x.id === r.teamId);
    // A later photo that agrees with its PCT wins over an earlier doubtful reading.
    if (at < 0) next.push(row);
    else if (manual || next[at].read?.status !== 'ok' || r.status === 'ok') next[at] = row;
    const i = at < 0 ? next.length - 1 : at;
    next[i] = { ...next[i], seen: [...(at < 0 ? [] : (prev[at]?.seen ?? [])), { photo, at: place }] };
  }
  return next;
}

/** Teams of the conferences in the photos that no photo has given yet, so none is lost unnoticed. */
export function MissingTeams({ rows, teams, season }: { rows: EditRow[]; teams: SeasonTeam[]; season: SeasonId }) {
  const { t } = usePrefs();
  const read = new Set(rows.map((r) => r.id));
  const conferences = new Set(teams.filter((x) => read.has(x.id)).map((x) => x.conference));
  const missing = teams.filter((x) => conferences.has(x.conference) && !read.has(x.id));
  if (!missing.length) return null;
  const names = missing.map((x) => resolveIdentity(x.id, season, false)?.name ?? x.id).join(', ');
  return (
    <p className="mt-2 rounded-lg bg-slate-100 px-2.5 py-2 text-[12.5px] leading-snug text-slate-700">
      {missing.length === 1
        ? t('1 team is missing: {names}. If it was in the photo, it could not be read.', { names })
        : t('{n} teams are missing: {names}. If one was in the photo, it could not be read.', { n: missing.length, names })}
    </p>
  );
}

/** After an edit the row counts as checked. */
export const editRow = (r: EditRow, patch: Partial<EditRow>): EditRow => ({
  ...r,
  ...patch,
  read: r.read ? { ...r.read, status: 'ok', suggestion: undefined } : undefined,
});

export const validWL = (r: EditRow) => /^\d{1,2}$/.test(r.w) && /^\d{1,2}$/.test(r.l);

interface Photo {
  url: string;
  status: 'waiting' | 'reading' | 'done' | 'error';
  progress: number;
  found: number;
}

function ReviewSheet({
  season,
  teams,
  saved,
  files,
  manual,
  only,
  onClose,
}: {
  season: SeasonId;
  teams: SeasonTeam[];
  saved: Record<string, WL>;
  files: File[];
  manual: boolean;
  /** Correct just this team. */
  only?: string;
  onClose: () => void;
}) {
  const { t } = usePrefs();
  const names = useMemo(() => namesFor(teams, season), [teams, season]);
  const [rows, setRows] = useState<EditRow[]>(() =>
    manual
      ? [...teams]
          .filter((x) => !only || x.id === only)
          .sort((a, b) => a.conference.localeCompare(b.conference) || a.id.localeCompare(b.id))
          .map((x) => ({
            id: x.id,
            w: saved[x.id] ? String(saved[x.id].w) : '',
            l: saved[x.id] ? String(saved[x.id].l) : '',
          }))
      : [],
  );
  const [photos, setPhotos] = useState<Photo[]>([]);
  const queue = useRef<File[]>([]);
  const busy = useRef(false);
  const touch = useTouch();
  const more = useRef<HTMLInputElement>(null);
  const moreCamera = useRef<HTMLInputElement>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      photos.forEach((p) => URL.revokeObjectURL(p.url));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enqueue = (list: File[]) => {
    const start = photos.length + queue.current.length;
    setPhotos((prev) => [
      ...prev,
      ...list.map((f) => ({
        url: URL.createObjectURL(f),
        status: 'waiting' as const,
        progress: 0,
        found: 0,
      })),
    ]);
    list.forEach((f, i) => queue.current.push(Object.assign(f, { __index: start + i })));
    void run();
  };

  const patchPhoto = (i: number, patch: Partial<Photo>) => setPhotos((prev) => prev.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  const run = async () => {
    if (busy.current) return;
    busy.current = true;
    while (queue.current.length && alive.current) {
      const file = queue.current.shift() as File & { __index: number };
      const i = file.__index;
      patchPhoto(i, { status: 'reading' });
      try {
        const read = await readStandingsPhoto(file, names, (p) => alive.current && patchPhoto(i, { progress: p }));
        if (!alive.current) break;
        patchPhoto(i, { status: 'done', progress: 1, found: read.length });
        setRows((prev) => mergeReadRows(prev, read, manual));
      } catch {
        if (alive.current) patchPhoto(i, { status: 'error' });
      }
    }
    busy.current = false;
  };

  useEffect(() => {
    if (files.length) enqueue(files);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (id: string, patch: Partial<EditRow>) =>
    setRows((prev) => prev.map((r) => (r.id === id ? editRow(r, patch) : r)));
  const accept = (id: string, wl: WL) => set(id, { w: String(wl.w), l: String(wl.l) });
  const remove = (id: string) => setRows((prev) => prev.filter((r) => r.id !== id));

  const toSave = rows.filter(validWL);
  const doubtful = rows.filter((r) => r.read?.status === 'check').length;
  const reading = photos.some((p) => p.status === 'waiting' || p.status === 'reading');

  // Correcting one team: the ones level with it (with the W-L typed here), to put them in the game's order.
  const [order, setOrder] = useState<string[] | null>(null);
  const one = only ? rows.find((r) => r.id === only) : undefined;
  const tied = one && validWL(one) ? tiedWith({ ...saved, [one.id]: { ...saved[one.id], w: Number(one.w), l: Number(one.l) } }, season, one.id) : null;
  const level = tied && order && order.length === tied.ids.length && order.every((id) => tied.ids.includes(id)) ? order : (tied?.ids ?? []);
  const move = (at: number, by: number) => {
    const next = [...level];
    [next[at], next[at + by]] = [next[at + by], next[at]];
    setOrder(next);
  };

  const save = () => {
    saveStandings(
      ERA.id,
      season,
      Object.fromEntries(toSave.map((r) => [r.id, { w: Number(r.w), l: Number(r.l) }])),
      only ? (order ? [level] : []) : photoLists(toSave),
    );
    onClose();
  };

  const onMore = (e: ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (list.length) enqueue(list);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[55] flex items-end sm:items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label={t('Check what was read')}
    >
      <button type="button" className="absolute inset-0 bg-brand-navy-deep/50 cursor-default" aria-label={t('Close')} onClick={onClose} />
      <div className="relative w-full sm:max-w-md max-h-[92vh] flex flex-col bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl">
        <div className="px-4 pt-2">
          <div className="w-10 h-1 rounded bg-slate-300 mx-auto mb-3 sm:hidden" />
          <div className="flex items-start justify-between gap-3">
            <h2 className="font-display text-lg font-bold text-slate-900 leading-snug">
              {only ? t('Correct the team') : manual ? t('Standings by hand') : t('Check what was read')}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 -mr-1 inline-flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
              aria-label={t('Close')}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto px-4 pb-3">
          {(photos.length > 0 || !manual) && (
            <div className="flex gap-2 overflow-x-auto pb-2 -mx-4 px-4 [scrollbar-width:none]">
              {photos.map((p, i) => (
                <div key={i} className="shrink-0 w-[132px]">
                  <div className="relative h-[74px] rounded-lg overflow-hidden bg-slate-800">
                    <img src={p.url} alt="" className="w-full h-full object-cover" />
                    {p.status !== 'done' && (
                      <div className="absolute inset-0 bg-black/55 flex flex-col items-center justify-center text-[#fff] text-[11px] font-semibold gap-1">
                        {p.status === 'error' ? (
                          <>
                            <AlertTriangle className="w-4 h-4" />
                            {t('Could not read it')}
                          </>
                        ) : (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            {p.status === 'waiting' ? t('Waiting') : `${Math.round(p.progress * 100)}%`}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 truncate">
                    {p.status === 'done'
                      ? t('{n} teams read', { n: p.found })
                      : p.status === 'error'
                        ? t('Check your connection')
                        : t('Reading…')}
                  </div>
                </div>
              ))}
              <input ref={more} type="file" accept="image/*" multiple className="hidden" onChange={onMore} />
              <input ref={moreCamera} type="file" accept="image/*" capture="environment" className="hidden" onChange={onMore} />
              <button
                type="button"
                onClick={() => (touch ? moreCamera : more).current?.click()}
                className="shrink-0 w-[104px] h-[74px] rounded-lg border-2 border-dashed border-slate-300 text-slate-600 text-[12px] font-semibold flex flex-col items-center justify-center gap-1 cursor-pointer hover:border-slate-400"
              >
                <Camera className="w-4 h-4" />
                {photos.length ? (touch ? t('Take another') : t('Another photo')) : t('Read photo')}
              </button>
              {touch && (
                <button
                  type="button"
                  onClick={() => more.current?.click()}
                  className="shrink-0 w-[80px] h-[74px] rounded-lg border-2 border-dashed border-slate-300 text-slate-600 text-[12px] font-semibold flex flex-col items-center justify-center gap-1 cursor-pointer hover:border-slate-400"
                >
                  <Images className="w-4 h-4" />
                  {t('Gallery')}
                </button>
              )}
            </div>
          )}

          {rows.length > 0 && (
            <ul className="mt-1">
              {rows.map((r) => (
                <ReviewRow
                  key={r.id}
                  row={r}
                  season={season}
                  before={saved[r.id]}
                  manual={manual}
                  onChange={set}
                  onAccept={accept}
                  onRemove={remove}
                />
              ))}
            </ul>
          )}
          {!manual && !reading && rows.length > 0 && <MissingTeams rows={rows} teams={teams} season={season} />}
          {!manual && !reading && photos.length > 0 && rows.length === 0 && (
            <p className="mt-2 text-[13px] text-slate-600">
              {t('No team found in the photo. Try a straighter photo, closer to the TV, of the Team Standings table.')}
            </p>
          )}
          {tied && level.length > 1 && (
            <div className="mt-3">
              <h3 className="text-[13px] font-bold text-slate-900">{t('Level on wins and losses')}</h3>
              <p className="text-[12px] leading-snug text-slate-500">{t('Put them in the order your game shows.')}</p>
              <ol className="mt-1">
                {level.map((id, i) => (
                  <li key={id} className="flex items-center gap-2 py-1 border-t border-slate-100 dark:border-slate-200 first:border-t-0">
                    <span className="w-6 text-center text-[13px] font-semibold tabular-nums text-slate-500">{tied.first + i}</span>
                    <TeamCrest teamId={id} size="sm" season={season} />
                    <span className={`min-w-0 flex-1 truncate text-[14px] text-slate-900 ${id === only ? 'font-bold' : 'font-medium'}`}>
                      <TeamName id={id} season={season} />
                    </span>
                    {([-1, 1] as const).map((by) => {
                      const Icon = by < 0 ? ChevronUp : ChevronDown;
                      const name = resolveIdentity(id, season, false)?.name ?? id;
                      return (
                        <button
                          key={by}
                          type="button"
                          onClick={() => move(i, by)}
                          disabled={i + by < 0 || i + by >= level.length}
                          aria-label={by < 0 ? t('Move {team} up', { team: name }) : t('Move {team} down', { team: name })}
                          className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 cursor-pointer hover:border-slate-400 disabled:opacity-30 disabled:cursor-default"
                        >
                          <Icon className="w-5 h-5" />
                        </button>
                      );
                    })}
                  </li>
                ))}
              </ol>
            </div>
          )}
          {!manual && (
            <p className="mt-2 text-[11.5px] text-slate-500">
              {t('The photo is read on your device and is neither saved nor sent. Teams you do not read keep what they had.')}
            </p>
          )}
        </div>

        <div className="px-4 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom))] border-t border-slate-100 dark:border-slate-200">
          {doubtful > 0 && (
            <p className="mb-2 text-[12px] font-semibold text-amber-800 dark:text-amber-300">
              {t('{n} to check (in amber)', { n: doubtful })}
            </p>
          )}
          <div className="flex gap-2">
            {manual && (only ? Boolean(saved[only]) : Object.keys(saved).length > 0) && (
              <button
                type="button"
                onClick={() => {
                  if (only) removeStandingsTeam(ERA.id, season, only);
                  else clearSeasonStandings(ERA.id, season);
                  onClose();
                }}
                className="h-11 px-3 rounded-xl border border-slate-200 text-sm font-semibold text-red-700 cursor-pointer"
              >
                {t('Clear')}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-11 rounded-xl border border-slate-200 text-sm font-semibold text-slate-800 cursor-pointer"
            >
              {t('Discard')}
            </button>
            <button
              type="button"
              onClick={save}
              disabled={reading || toSave.length === 0}
              className="flex-[2] h-11 rounded-xl bg-brand-orange text-[#fff] text-sm font-bold cursor-pointer disabled:opacity-50 disabled:cursor-default"
            >
              {reading ? t('Reading…') : only ? t('Save') : t('Save standings')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function ReviewRow({
  row,
  season,
  before,
  manual,
  onChange,
  onAccept,
  onRemove,
}: {
  row: EditRow;
  season: SeasonId;
  before?: WL;
  manual: boolean;
  onChange: (id: string, patch: Partial<EditRow>) => void;
  onAccept: (id: string, wl: WL) => void;
  onRemove: (id: string) => void;
}) {
  const { t } = usePrefs();
  const check = row.read?.status === 'check';
  const changed = before && (String(before.w) !== row.w || String(before.l) !== row.l);
  const input =
    'w-11 h-9 rounded-lg border border-slate-200 bg-white text-center text-[15px] font-semibold tabular-nums text-slate-900 focus:border-brand-orange focus:outline-none';
  return (
    <li
      className={`py-1.5 border-t border-slate-100 dark:border-slate-200 first:border-t-0 ${check ? 'bg-amber-50 dark:bg-amber-500/10 -mx-2 px-2 rounded-lg' : ''}`}
    >
      <div className="flex items-center gap-2">
        <TeamCrest teamId={row.id} size="sm" season={season} />
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-slate-900 truncate">
            <TeamName id={row.id} season={season} />
          </div>
          {changed && <div className="text-[11px] text-slate-500">{t('before {wl}', { wl: `${before!.w}-${before!.l}` })}</div>}
        </div>
        <input
          aria-label={t('Wins')}
          inputMode="numeric"
          className={input}
          value={row.w}
          onChange={(e) =>
            onChange(row.id, {
              w: e.target.value.replace(/\D/g, '').slice(0, 2),
            })
          }
        />
        <span className="text-slate-400">-</span>
        <input
          aria-label={t('Losses')}
          inputMode="numeric"
          className={input}
          value={row.l}
          onChange={(e) =>
            onChange(row.id, {
              l: e.target.value.replace(/\D/g, '').slice(0, 2),
            })
          }
        />
        <span className="w-6 flex justify-center">
          {check ? (
            <AlertTriangle className="w-4 h-4 text-amber-600" aria-label={t('To check')} />
          ) : row.read ? (
            <Check className="w-4 h-4 text-emerald-600" aria-label={t('Read correctly')} />
          ) : null}
        </span>
        {!manual && (
          <button
            type="button"
            onClick={() => onRemove(row.id)}
            className="w-7 h-7 -mr-1 inline-flex items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 cursor-pointer"
            aria-label={t('Leave out')}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {check && row.read && (
        <div className="mt-1 ml-9 text-[12px] leading-snug text-amber-900 dark:text-amber-200 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>
            {row.read.pct !== undefined
              ? t('{wl} does not match the PCT in the photo ({pct}).', {
                  wl: `${row.read.wl.w}-${row.read.wl.l}`,
                  pct: `.${String(row.read.pct).padStart(3, '0')}`,
                })
              : t('The games played do not match the other teams.')}
          </span>
          {row.read.suggestion && (
            <button
              type="button"
              onClick={() => onAccept(row.id, row.read!.suggestion!)}
              className="h-7 px-2.5 rounded-full bg-white border border-amber-300 text-[12px] font-bold text-slate-900 cursor-pointer"
            >
              {t('It is {wl}', {
                wl: `${row.read.suggestion.w}-${row.read.suggestion.l}`,
              })}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
