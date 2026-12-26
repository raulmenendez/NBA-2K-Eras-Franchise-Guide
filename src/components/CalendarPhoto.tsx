import { AlertTriangle, Camera, Images, Loader2, X } from 'lucide-react';
import { ChangeEvent, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTouch } from '../hooks/useTouch';
import { usePrefs } from '../i18n/PreferencesContext';
import { Game } from '../utils/gameDay';
import { CalendarReading, readCalendarPhoto } from '../utils/photoOcr';
import { postseasonStart } from '../utils/agenda';
import { WL } from '../utils/standings';
import { MiniCrest, useDateFmt, useMatchup } from './GameDay';
import { namesFor, seasonTeams } from './StandingsView';

type Matchup = ReturnType<typeof useMatchup>;

/** «Read photo» button for the calendar: opens the gallery/camera, then the review sheet. */
export function CalendarPhotoButton({ m }: { m: Matchup }) {
  const { t } = usePrefs();
  const touch = useTouch();
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[] | null>(null);
  const onFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (list.length) setFiles(list);
  };
  return (
    <>
      <input ref={input} type="file" accept="image/*" multiple className="hidden" onChange={onFiles} />
      <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={onFiles} />
      <button
        type="button"
        // On a phone or tablet the camera opens straight away; on a PC, the files.
        onClick={() => (touch ? camera : input).current?.click()}
        className="inline-flex items-center gap-1.5 min-h-9 px-2.5 rounded-md border border-slate-200 text-[12.5px] font-semibold text-slate-700 cursor-pointer"
      >
        <Camera className="w-3.5 h-3.5" />
        {t('Read photo')}
      </button>
      {touch && (
        <button
          type="button"
          onClick={() => input.current?.click()}
          aria-label={t('Gallery')}
          title={t('Gallery')}
          className="inline-flex items-center justify-center min-h-9 w-9 rounded-md border border-slate-200 text-slate-700 cursor-pointer"
        >
          <Images className="w-3.5 h-3.5" />
        </button>
      )}
      {files && <CalendarPhotoSheet m={m} files={files} onClose={() => setFiles(null)} />}
    </>
  );
}

interface Row {
  day: string;
  a: string;
  b: string;
  game?: Game;
  /** Already noted with this same score. */
  same: boolean;
  include: boolean;
  /** Your game of that day was played, but its result could not be read: to type by hand. */
  missing?: boolean;
}

/** Results read from calendar photos, matched with your games by day, to check before saving. */
export function useCalendarReview(m: Matchup) {
  const [rows, setRows] = useState<Row[]>([]);
  const [recordRead, setRecordRead] = useState<WL | null>(null);
  /** What the reader needs to know to notice what it could not read. */
  const context = {
    seasonStartYear: Number(m.season.slice(0, 4)),
    myNames: m.myTeam ? (namesFor(seasonTeams(m.season).filter((x) => x.id === m.myTeam), m.season)[0]?.names ?? []) : [],
    gameDays: m.games.map(([d]) => d),
  };
  const merge = ({ games, missing, record }: CalendarReading) => {
    setRows((prev) => {
      const next = [...prev];
      for (const r of games) {
        const at = next.findIndex((x) => x.day === r.day);
        // A result read in another photo fills the one that was missing (unless you typed it).
        if (at >= 0 && !(next[at].missing && !validRow(next[at]))) continue;
        const game = m.allGames[r.day];
        const same = Boolean(game?.score && game.score[0] === r.score[0] && game.score[1] === r.score[1]);
        const row = { day: r.day, a: String(r.score[0]), b: String(r.score[1]), game, same, include: Boolean(game) && !same };
        if (at >= 0) next[at] = row;
        else next.push(row);
      }
      for (const day of missing) {
        const game = m.allGames[day];
        if (!game || game.result || next.some((x) => x.day === day)) continue;
        next.push({ day, a: '', b: '', game, same: false, include: true, missing: true });
      }
      return next.sort((p, q) => p.day.localeCompare(q.day));
    });
    // Of several photos, the most recent record.
    if (record) setRecordRead((prev) => (prev && prev.w + prev.l >= record.w + record.l ? prev : record));
  };
  const set = (day: string, p: Partial<Row>) => setRows((prev) => prev.map((r) => (r.day === day ? { ...r, ...p } : r)));
  const toSave = rows.filter((r) => r.game && r.include && validRow(r));
  const save = () =>
    m.importGames(
      toSave.map((r) => {
        const score: [number, number] = [Number(r.a), Number(r.b)];
        return [r.day, { ...r.game!, score, result: score[0] > score[1] ? 'W' : 'L' }];
      }),
    );
  const unreadDays = rows.filter((r) => r.missing && !validRow(r)).map((r) => r.day);
  const unread = unreadDays.length;

  // The W-L the photo shows, against the results you will have once these are saved.
  const results = new Map(
    m.games.filter(([d, g]) => g.result && d < postseasonStart(m.season)).map(([d, g]) => [d, g.result === 'W'] as const),
  );
  for (const r of toSave) if (r.day < postseasonStart(m.season)) results.set(r.day, Number(r.a) > Number(r.b));
  const wins = [...results.values()].filter(Boolean).length;
  const noted: WL = { w: wins, l: results.size - wins };
  const pending = recordRead ? recordRead.w + recordRead.l - results.size : 0;
  const mismatch = recordRead && pending === 0 && recordRead.w !== wins;
  const recordCheck = recordRead && (pending > 0 || mismatch) ? { photo: recordRead, noted, pending } : null;
  return { rows, context, merge, set, toSave, save, unread, unreadDays, recordCheck };
}

export type CalendarReview = ReturnType<typeof useCalendarReview>;
const validRow = (r: Row) => /^\d{2,3}$/.test(r.a) && /^\d{2,3}$/.test(r.b) && r.a !== r.b;

interface Photo {
  url: string;
  status: 'waiting' | 'reading' | 'done' | 'error';
  progress: number;
  found: number;
}

/**
 * Results read from photos of the MyNBA calendar, matched with the games of your calendar by
 * day, to check before saving them (the score is yours first, so the result follows from it).
 */
function CalendarPhotoSheet({ m, files, onClose }: { m: Matchup; files: File[]; onClose: () => void }) {
  const { t } = usePrefs();
  const review = useCalendarReview(m);
  const { rows, merge, toSave } = review;
  const [photos, setPhotos] = useState<Photo[]>([]);
  const queue = useRef<{ file: File; index: number }[]>([]);
  const count = useRef(0);
  const busy = useRef(false);
  const alive = useRef(true);
  const touch = useTouch();
  const more = useRef<HTMLInputElement>(null);
  const moreCamera = useRef<HTMLInputElement>(null);
  const urls = useRef<string[]>([]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      urls.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const patch = (i: number, p: Partial<Photo>) => setPhotos((prev) => prev.map((x, j) => (j === i ? { ...x, ...p } : x)));

  const run = async () => {
    if (busy.current) return;
    busy.current = true;
    while (queue.current.length && alive.current) {
      const { file, index } = queue.current.shift()!;
      patch(index, { status: 'reading' });
      try {
        const read = await readCalendarPhoto(file, review.context, (p) => alive.current && patch(index, { progress: p }));
        if (!alive.current) break;
        patch(index, { status: 'done', progress: 1, found: read.games.length });
        merge(read);
      } catch {
        if (alive.current) patch(index, { status: 'error' });
      }
    }
    busy.current = false;
  };

  const enqueue = (list: File[]) => {
    const added = list.map((file) => {
      const url = URL.createObjectURL(file);
      urls.current.push(url);
      return { file, index: count.current++, url };
    });
    setPhotos((prev) => [...prev, ...added.map(({ url }) => ({ url, status: 'waiting' as const, progress: 0, found: 0 }))]);
    queue.current.push(...added.map(({ file, index }) => ({ file, index })));
    void run();
  };

  useEffect(() => {
    enqueue(files);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reading = photos.some((p) => p.status === 'waiting' || p.status === 'reading');

  const save = () => {
    review.save();
    onClose();
  };

  const onMore = (e: ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (list.length) enqueue(list);
  };


  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label={t('Results from a photo')}
    >
      <button type="button" className="absolute inset-0 bg-brand-navy-deep/50 cursor-default" aria-label={t('Close')} onClick={onClose} />
      <div className="relative w-full sm:max-w-md max-h-[92vh] flex flex-col bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl">
        <div className="px-4 pt-2">
          <div className="w-10 h-1 rounded bg-slate-300 mx-auto mb-3 sm:hidden" />
          <div className="flex items-start justify-between gap-3">
            <h2 className="font-display text-lg font-bold text-slate-900 leading-snug">{t('Results from a photo')}</h2>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 -mr-1 inline-flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 cursor-pointer shrink-0"
              aria-label={t('Close')}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <p className="text-[12.5px] text-slate-500 mt-0.5 mb-2">
            {t('Photo of the Calendar of your save: each result goes to your game of that day.')}
          </p>
        </div>

        <div className="overflow-y-auto px-4 pb-3">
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
                    ? t('{n} results read', { n: p.found })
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
              {touch ? t('Take another') : t('Another photo')}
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

          <CalendarRows review={review} />
          {!reading && photos.length > 0 && rows.length === 0 && (
            <p className="mt-2 text-[13px] text-slate-600">
              {t('No result found. Try a straighter photo of the Calendar, closer to the TV.')}
            </p>
          )}
          <p className="mt-2 text-[11.5px] text-slate-500">
            {t(
              'Days with no score in the photo (games not played or not read) are left as they were. The photo is read on your device and is neither saved nor sent.',
            )}
          </p>
        </div>

        <div className="px-4 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom))] border-t border-slate-100 dark:border-slate-200 flex gap-2">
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
            {reading ? t('Reading…') : t('Save {n} results', { n: toSave.length })}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Results read, one per day, with your game that day and the score to correct. */
export function CalendarRows({ review }: { review: CalendarReview }) {
  const { t } = usePrefs();
  const fmt = useDateFmt();
  const { rows, set, unread, unreadDays, recordCheck } = review;
  const valid = validRow;
  const input =
    'w-12 h-9 rounded-lg border border-slate-200 bg-white text-center text-[15px] font-semibold tabular-nums text-slate-900 focus:border-brand-orange focus:outline-none';
  const unreadLabel = unreadDays.map((d) => fmt(d, { day: 'numeric', month: 'short' })).join(', ');
  const wl = (r: WL) => `${r.w}-${r.l}`;
  return (
    <>
          {(unread > 0 || recordCheck) && (
            <div
              role="status"
              className="mt-1 mb-1.5 rounded-lg bg-amber-50 dark:bg-amber-500/10 px-2.5 py-2 text-[12.5px] leading-snug text-amber-900 dark:text-amber-200 flex gap-2"
            >
              <AlertTriangle className="w-4 h-4 mt-px shrink-0" aria-hidden="true" />
              <div className="min-w-0 space-y-1">
                {unread > 0 && (
                  <p>
                    {unread === 1
                      ? t('1 result could not be read ({days}). Type it in its row, or leave it blank.', { days: unreadLabel })
                      : t('{n} results could not be read ({days}). Type them in their rows, or leave them blank.', { n: unread, days: unreadLabel })}
                  </p>
                )}
                {recordCheck && (
                  <p>
                    {recordCheck.pending > 0
                      ? recordCheck.pending === 1
                        ? t('Your photo says {photo} and with these you have {noted}: 1 game is missing.', {
                            photo: wl(recordCheck.photo),
                            noted: wl(recordCheck.noted),
                          })
                        : t('Your photo says {photo} and with these you have {noted}: {n} games are missing.', {
                            photo: wl(recordCheck.photo),
                            noted: wl(recordCheck.noted),
                            n: recordCheck.pending,
                          })
                      : t('Your photo says {photo} and with these you have {noted}: check the scores.', {
                          photo: wl(recordCheck.photo),
                          noted: wl(recordCheck.noted),
                        })}
                  </p>
                )}
              </div>
            </div>
          )}
          {rows.length > 0 && (
            <ul className="mt-1">
              {rows.map((r) => {
                const a = Number(r.a);
                const b = Number(r.b);
                const win = valid(r) ? a > b : null;
                const changed = r.game?.score && !r.same;
                return (
                  <li
                    key={r.day}
                    className={`py-1.5 border-t border-slate-100 dark:border-slate-200 first:border-t-0 flex items-center gap-2 ${
                      !r.game || r.same ? 'opacity-60' : ''
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={r.include && Boolean(r.game) && !r.same}
                      disabled={!r.game || r.same}
                      onChange={(e) => set(r.day, { include: e.target.checked })}
                      aria-label={t('Save this result')}
                      className="w-4 h-4 accent-[var(--color-brand-orange)] shrink-0"
                    />
                    <div className="w-[52px] shrink-0 text-[12.5px] font-semibold text-slate-900 capitalize">
                      {fmt(r.day, { day: 'numeric', month: 'short' })}
                    </div>
                    <div className="min-w-0 flex-1 text-[12px] leading-tight">
                      {r.game ? (
                        <span className="inline-flex items-center gap-1">
                          <MiniCrest teamId={r.game.rival} away={r.game.away} />
                        </span>
                      ) : (
                        <span className="text-slate-500">{t('No game that day in your calendar')}</span>
                      )}
                      {r.missing && !valid(r) && (
                        <div className="font-semibold text-amber-800 dark:text-amber-300">{t('Not read')}</div>
                      )}
                      {r.same && <div className="text-slate-500">{t('Already noted')}</div>}
                      {changed && r.game?.score && (
                        <div className="text-slate-500">{t('before {wl}', { wl: `${r.game.score[0]}-${r.game.score[1]}` })}</div>
                      )}
                    </div>
                    {r.game && !r.same && (
                      <span
                        className={`w-5 text-center text-[13px] font-extrabold ${win === null ? 'text-slate-400' : win ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}
                      >
                        {win === null ? '·' : win ? t('W') : t('L')}
                      </span>
                    )}
                    <input
                      aria-label={t('Your points')}
                      inputMode="numeric"
                      className={input}
                      value={r.a}
                      disabled={!r.game || r.same}
                      onChange={(e) => set(r.day, { a: e.target.value.replace(/\D/g, '').slice(0, 3), include: true })}
                    />
                    <span className="text-slate-400">-</span>
                    <input
                      aria-label={t('Rival points')}
                      inputMode="numeric"
                      className={input}
                      value={r.b}
                      disabled={!r.game || r.same}
                      onChange={(e) => set(r.day, { b: e.target.value.replace(/\D/g, '').slice(0, 3), include: true })}
                    />
                  </li>
                );
              })}
            </ul>
          )}
    </>
  );
}
