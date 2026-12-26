import { Pencil } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { usePrefs } from '../i18n/PreferencesContext';
import { useTeamLook } from '../teamLook';
import { SeasonId } from '../types/nba';
import type { Game, RealGame } from '../utils/gameDay';
import { fixturesOn, SimPowerLine } from '../utils/realLeague';
import { WL } from '../utils/standings';
import { GameEditor, ScoreSheet } from './GameDay';
import { PowerFoldButton, usePowerFold } from './PowerFold';
import { DayHeading, WeekStrip, FixtureCard, useDayLabel } from './RealLeague';
import { TeamCrest } from './TeamCrest';

/** Clasificación → Tu partida: the power ranking and the games of your save, like their real NBA twins. */

const th = 'py-1.5 px-1 text-right font-semibold';

/** Power ranking of your save, with each team's place in the real one. */
export function SimPowerPanel({
  ranked,
  season,
  myTeam,
  realPlaces,
}: {
  ranked: SimPowerLine[];
  season: SeasonId;
  myTeam: string | null;
  realPlaces: Record<string, number>;
}) {
  const { t } = usePrefs();
  const { getLook } = useTeamLook();
  const hasOvr = ranked.some((r) => r.ovr);
  const hasWl = ranked.some((r) => r.wl);
  const showReal = Object.keys(realPlaces).length > 0;
  const fold = usePowerFold(ranked.map((r) => r.id), myTeam);
  // On the narrowest phones the W-L gives way (the Table tab has it).
  const wlClass = hasOvr && showReal ? 'max-[359px]:hidden' : '';
  if (!ranked.length)
    return <p className="text-[13px] text-slate-500 px-1 py-2">{t('Read a photo of your standings to see the power ranking of your save.')}</p>;
  return (
    <>
      <table className="w-full text-[13px] sm:text-sm tabular-nums">
        <thead>
          <tr className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
            <th className="w-6 py-1.5 text-center font-semibold">#</th>
            <th className="py-1.5 pl-1 text-left font-semibold">{t('Team')}</th>
            {hasWl && <th className={`${th} ${wlClass}`}>{t('W-L')}</th>}
            {hasOvr && (
              <th className={th} title={t('Average OVR of the starting five')}>
                {t('Average')}
              </th>
            )}
            {showReal && (
              <>
                <th className={th}>{t('Real')}</th>
                <th className={`${th} pr-0.5`}>±</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {ranked.map((r, i) => {
            if (!fold.shows(r.id, i)) return null;
            const mine = r.id === myTeam;
            const look = getLook(r.id, season);
            const real = realPlaces[r.id];
            const d = real ? real - (i + 1) : 0;
            return (
              <tr
                key={r.id}
                className={`border-t border-slate-100 dark:border-slate-200 ${mine ? 'bg-amber-50 dark:bg-amber-500/10 font-bold' : ''}`}
              >
                <td className="py-1.5 text-center text-slate-500 font-medium">{i + 1}</td>
                <td className="py-1.5 pl-2">
                  <span className="flex items-center gap-2 min-w-0">
                    <TeamCrest teamId={r.id} size="sm" season={season} />
                    <span className={`truncate ${mine ? 'text-slate-900' : 'text-slate-800'}`}>
                      <span className="hidden sm:inline">{look?.city} </span>
                      {look?.name ?? r.id}
                    </span>
                  </span>
                </td>
                {hasWl && <td className={`py-1.5 px-1 text-right text-slate-900 whitespace-nowrap ${wlClass}`}>{r.wl ? `${r.wl.w}-${r.wl.l}` : '–'}</td>}
                {hasOvr && <td className="py-1.5 px-1 text-right text-slate-600">{r.ovr ? Math.round(r.ovr) : '–'}</td>}
                {showReal && (
                  <>
                    <td className="py-1.5 px-1 text-right text-slate-500 font-normal whitespace-nowrap">{real ? `${real}.º` : '–'}</td>
                    <td
                      className={`py-1.5 pl-1 pr-0.5 text-right font-bold ${
                        d > 0 ? 'text-emerald-700 dark:text-emerald-400' : d < 0 ? 'text-red-700 dark:text-red-400' : 'text-slate-400 font-normal'
                      }`}
                      title={t('Places better (+) or worse (−) in your league than in the real power ranking')}
                    >
                      {!real ? '' : d > 0 ? `+${d}` : d < 0 ? `−${-d}` : '='}
                    </td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      <PowerFoldButton {...fold} />
      <p className="mt-2 px-0.5 text-[12px] leading-snug text-slate-500">
        {t(
          hasOvr && hasWl
            ? 'The app’s own ranking: your standings’ W-L plus the average OVR of each starting five.'
            : hasWl
              ? 'The app’s own ranking: your standings’ W-L (this season has no OVR data).'
              : 'The app’s own ranking: average OVR of each starting five, until you read your standings.',
        )}{' '}
        {showReal && t('«Real»: place in the real power ranking.')}
      </p>
    </>
  );
}

/** Your games by day, played or to play, with the other games of that day when you follow the real schedule. */
export function SimResultsPanel({
  games,
  allGames,
  season,
  myTeam,
  agendaDay,
  schedule,
  records,
  onSave,
}: {
  games: [string, Game][];
  allGames: Record<string, Game>;
  season: SeasonId;
  myTeam: string | null;
  agendaDay: string | null;
  schedule: Record<string, RealGame[]> | null;
  /** W-L of each team in your save. */
  records?: Record<string, WL>;
  onSave: (day: string, game: Game | null) => void;
}) {
  const { t } = usePrefs();
  const label = useDayLabel();
  // Your Agenda day when the others play and you do not, if your save follows the real schedule
  // (your last game before that day is also a real one).
  const leagueDay = useMemo(() => {
    const mine = myTeam ? schedule?.[myTeam] : undefined;
    if (!agendaDay || !schedule || !mine || allGames[agendaDay] || mine.some((g) => g[0] === agendaDay)) return null;
    const last = games.filter(([d]) => d < agendaDay).pop() ?? games[0];
    const follows = last && mine.some((g) => g[0] === last[0] && g[1] === last[1].rival);
    return follows && fixturesOn(schedule, agendaDay, true).length ? agendaDay : null;
  }, [agendaDay, schedule, myTeam, allGames, games]);
  const days = useMemo(() => [...games.map(([d]) => d), ...(leagueDay ? [leagueDay] : [])].sort(), [games, leagueDay]);
  // Where your save is: your Agenda day or the last one with games before it, else the last one with a result.
  const home = useMemo(() => {
    const upTo = agendaDay ? days.filter((d) => d <= agendaDay).pop() : games.filter(([, g]) => g.result).pop()?.[0];
    return upTo ?? days[0] ?? null;
  }, [agendaDay, days, games]);
  const [picked, setDay] = useState<string | null>(home);
  useEffect(() => setDay(home), [home]);
  const [scoreDay, setScoreDay] = useState<string | null>(null);
  const [editDay, setEditDay] = useState<string | null>(null);
  const day = picked && (allGames[picked] || picked === leagueDay) ? picked : home;
  const game = day ? allGames[day] : undefined;
  if (!myTeam) return <p className="text-[13px] text-slate-500 px-1 py-2">{t('Choose your team to see its games here.')}</p>;
  if (!day || (!game && day !== leagueDay))
    return <p className="text-[13px] text-slate-500 px-1 py-2">{t('No games yet: add them in the Agenda’s calendar, by photo or by hand.')}</p>;

  const real = game && schedule?.[myTeam]?.find((g) => g[0] === day && g[1] === game.rival);
  const others = (real || !game) && schedule ? fixturesOn(schedule, day, true).filter((g) => g.away !== myTeam && g.home !== myTeam) : [];
  const away = game?.away ? myTeam : (game?.rival ?? '');
  const homeTeam = game?.away ? game.rival : myTeam;
  const winner = game?.result ? (game.result === 'W' ? myTeam : game.rival) : undefined;
  const points = (id: string) => game?.score?.[id === myTeam ? 0 : 1] ?? (id === winner ? t('Win') : '');
  const total = others.length + (game ? 1 : 0);
  const realWon = real && real[3] !== undefined && real[4] !== undefined ? real[3] > real[4] : null;
  return (
    <>
      <WeekStrip days={days} day={day} onPick={setDay} isPlayed={(d) => Boolean(allGames[d]?.result)} />
      <DayHeading
        title={label(day, true)}
        note={others.length > 0 ? t(total === 1 ? '1 game' : '{n} games', { n: total }) : t(game?.result ? 'Your game' : 'Your game · to be played')}
        back={home && day !== home ? { label: t('Back to your day'), go: () => setDay(home) } : undefined}
      />
      <div className="grid gap-1.5 sm:grid-cols-2 items-start">
        {game && (
          <FixtureCard
            game={{ away, home: homeTeam }}
            season={season}
            myTeam={myTeam}
            records={records}
            score={winner ? [points(away), points(homeTeam)] : undefined}
            winner={winner}
          >
            <div className="mt-1.5 pt-1 border-t border-amber-200 dark:border-amber-500/30 flex items-center justify-between gap-2 font-normal">
              <span className="text-[12px] text-slate-600">
                {realWon !== null && (
                  <>
                    {t('In real life')}:{' '}
                    <span className="whitespace-nowrap">
                      {t(realWon ? 'Won' : 'Lost')} {real![3]}-{real![4]}
                    </span>
                  </>
                )}
              </span>
              <button
                type="button"
                onClick={() => setScoreDay(day)}
                className="shrink-0 inline-flex items-center gap-1 h-9 px-1.5 -mb-1 rounded-lg text-[12.5px] font-semibold text-slate-900 hover:underline cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                {t(game.result ? 'Edit' : 'Note result')}
              </button>
            </div>
          </FixtureCard>
        )}
        {others.map((g) => (
          <FixtureCard key={g.away + g.home} game={g} season={season} myTeam={myTeam} records={records} />
        ))}
      </div>
      {others.length > 0 && (
        <p className="mt-2 px-0.5 text-[12px] leading-snug text-slate-500">
          {t('Of the other teams your save only gives the W-L, so their games have no score.')}
        </p>
      )}
      {scoreDay && (
        <ScoreSheet
          day={scoreDay}
          games={games}
          myTeam={myTeam}
          onSave={onSave}
          onEditGame={(d) => {
            setScoreDay(null);
            setEditDay(d);
          }}
          onClose={() => setScoreDay(null)}
        />
      )}
      {editDay && (
        <GameEditor
          day={editDay}
          game={allGames[editDay]}
          season={season}
          myTeam={myTeam}
          onSave={(g) => {
            onSave(editDay, g);
            setEditDay(null);
          }}
          onClose={() => setEditDay(null)}
        />
      )}
    </>
  );
}
