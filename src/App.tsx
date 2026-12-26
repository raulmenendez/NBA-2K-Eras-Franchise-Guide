import { MyTeamProvider, setStoredMyTeam } from './myTeam';
import { gameDayBackup, restoreGameDayBackup } from './utils/gameDay';
import { playoffsBackup, restorePlayoffsBackup } from './utils/playoffs';
import { historyBackup, restoreHistoryBackup } from './utils/seasonHistory';
import { syncModernSeasons } from './data/modern/futureSeasons';
import { restoreStandingsBackup, standingsBackup } from './utils/standings';
import { TeamLookProvider } from './teamLook';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMediaQuery, WIDE_QUERY } from './hooks/useMediaQuery';
import { BackToTop } from './components/BackToTop';
import {
  buildSeedFromHistoricalTrade,
  CustomTradeModal,
  CustomTradeSeed,
} from './components/CustomTradeModal';
import { LeagueRostersView } from './components/LeagueRostersView';
import { RealityStripGaps, RealityStripMeter } from './components/RealRosterPanels';
import { realSeasonFor } from './utils/realRosters';
import { FreeAgentPool } from './components/FreeAgentPool';
import { NextUpStrip } from './components/NextUp';
import { AgendaResizer } from './components/AgendaResizer';
import { MobileBottomNav } from './components/MobileBottomNav';
import { OfflineIndicator } from './components/OfflineIndicator';
import { UpdatePrompt } from './components/UpdatePrompt';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RetirementQueueView } from './components/RetirementQueueView';
import { SigningQueueView } from './components/SigningQueueView';
import { SeasonStrip } from './components/SeasonSwitcher';
import { Sidebar } from './components/Sidebar';
import { TimelineView } from './components/TimelineView';
import { AgendaMode, AgendaPage } from './components/AgendaPage';
import type { AgendaItem } from './utils/agenda';
import { ActiveTab, TopBar } from './components/TopBar';
import { GameDayPage } from './components/GameDay';
import { DraftStars } from './components/DraftStars';
import { StandingsView } from './components/StandingsView';
import { OPEN_STANDINGS_EVENT } from './utils/standings';
import { ResetEraDialog } from './components/ResetEraDialog';
import { useEraSwitch } from './eraContext';
import { TradeQueueView } from './components/TradeQueueView';
import { TransactionLogView } from './components/TransactionLogView';
import { ERA, isCurrentSeason, HISTORICAL_RETIREMENTS, HISTORICAL_SIGNINGS, HISTORICAL_TRADES, SEASONS, TEAM_MAP } from './data/era';
import { usePWAInstall } from './hooks/usePWAInstall';
import { usePrefs } from './i18n/PreferencesContext';
import {
  CustomTrade,
  HistoricalTrade,
  LeagueLedgerState,
  Player,
  RetiredPlayerEntry,
  RosterMove,
  SeasonId,
  TradeDecisionStatus,
} from './types/nba';
import { computeLeagueRosters, resolvePlayer } from './utils/rosterEngine';
import { useLeagueReality } from './hooks/useLeagueReality';
import { computeNavBadges } from './utils/pendingBadges';
import { useNewRealResults } from './utils/realNews';
import { useNewRumors } from './hooks/useNewRumors';
import { hasLiveRumors } from './data/modern/rumors';

function defaultState(): LeagueLedgerState {
  return {
    activeSeason: ERA.startSeason,
    decisions: {},
    decisionTimestamps: {},
    retirementDecisions: {},
    retirementTimestamps: {},
    manualRetirements: {},
    customTrades: [],
    customPlayers: [],
    usingCustomBaseRoster: true,
    includePreTipoffTrades: false,
    signingDecisions: {},
    signingTimestamps: {},
    rosterMoves: [],
    ...(ERA.id === 'kobe' ? { kobeBaseVersion: KOBE_BASE_VERSION } : {}),
  };
}

function isEraSeason(season: unknown): season is SeasonId {
  return SEASONS.some((s) => s.id === season);
}

/**
 * The Jordan Era used to have a separate "1992 Offseason" season; its moves now
 * live in 1992-93 like every other summer. Rewrite old saves and backups.
 */
function migrateLegacySeasons(parsed: Partial<LeagueLedgerState>): Partial<LeagueLedgerState> {
  const raw = JSON.stringify(parsed);
  return raw.includes('"1992-offseason"')
    ? (JSON.parse(raw.replaceAll('"1992-offseason"', '"1992-93"')) as Partial<LeagueLedgerState>)
    : parsed;
}

const KOBE_BASE_VERSION = 2;
/** Day before Opening Night 2003: the old Kobe Era starting point. */
const KOBE_OLD_START_CUTOFF = '2003-10-29';

/**
 * The Kobe Era used to start on Opening Night 2003. Saves made then are moved to the new
 * Oct 2002 start: every 2002–03 and summer 2003 card is marked executed, so their 2003–04
 * rosters stay exactly as they were. A save with no decisions yet simply starts in 2002–03.
 */
function migrateKobeStart(state: LeagueLedgerState, input: Partial<LeagueLedgerState>): LeagueLedgerState {
  if (ERA.id !== 'kobe' || (input.kobeBaseVersion ?? 1) >= KOBE_BASE_VERSION) return state;
  const touched =
    Object.keys(state.decisions).length +
    Object.keys(state.signingDecisions ?? {}).length +
    Object.keys(state.retirementDecisions ?? {}).length +
    state.customTrades.length +
    (state.rosterMoves?.length ?? 0) +
    Object.keys(state.manualRetirements ?? {}).length;
  if (touched === 0 && state.activeSeason === '2003-04') {
    return { ...state, activeSeason: ERA.startSeason, kobeBaseVersion: KOBE_BASE_VERSION };
  }
  const now = new Date().toISOString();
  const decisions = { ...state.decisions };
  const decisionTimestamps = { ...state.decisionTimestamps };
  for (const t of HISTORICAL_TRADES) {
    if (t.date < KOBE_OLD_START_CUTOFF && !decisions[t.id]) {
      decisions[t.id] = 'executed';
      decisionTimestamps[t.id] = now;
    }
  }
  const signingDecisions = { ...(state.signingDecisions ?? {}) };
  const signingTimestamps = { ...(state.signingTimestamps ?? {}) };
  for (const s of HISTORICAL_SIGNINGS) {
    if (s.date < KOBE_OLD_START_CUTOFF && !signingDecisions[s.id]) {
      signingDecisions[s.id] = 'executed';
      signingTimestamps[s.id] = now;
    }
  }
  const retirementDecisions = { ...(state.retirementDecisions ?? {}) };
  const retirementTimestamps = { ...(state.retirementTimestamps ?? {}) };
  for (const r of HISTORICAL_RETIREMENTS) {
    if (r.date < KOBE_OLD_START_CUTOFF && !retirementDecisions[r.id]) {
      retirementDecisions[r.id] = 'executed';
      retirementTimestamps[r.id] = now;
    }
  }
  return {
    ...state,
    decisions,
    decisionTimestamps,
    signingDecisions,
    signingTimestamps,
    retirementDecisions,
    retirementTimestamps,
    kobeBaseVersion: KOBE_BASE_VERSION,
  };
}

function normalizeState(input: Partial<LeagueLedgerState>): LeagueLedgerState {
  return migrateKobeStart(normalizeFields(input), input);
}

function normalizeFields(input: Partial<LeagueLedgerState>): LeagueLedgerState {
  const parsed = migrateLegacySeasons(input);
  return {
    activeSeason: isEraSeason(parsed.activeSeason) ? parsed.activeSeason : ERA.startSeason,
    decisions: parsed.decisions ?? {},
    decisionTimestamps: parsed.decisionTimestamps ?? {},
    retirementDecisions: parsed.retirementDecisions ?? {},
    retirementTimestamps: parsed.retirementTimestamps ?? {},
    manualRetirements: parsed.manualRetirements ?? {},
    customTrades: Array.isArray(parsed.customTrades) ? parsed.customTrades : [],
    customPlayers: Array.isArray(parsed.customPlayers) ? parsed.customPlayers : [],
    usingCustomBaseRoster: parsed.usingCustomBaseRoster ?? true,
    includePreTipoffTrades: Boolean(parsed.includePreTipoffTrades),
    signingDecisions: parsed.signingDecisions ?? {},
    signingTimestamps: parsed.signingTimestamps ?? {},
    rosterMoves: Array.isArray(parsed.rosterMoves) ? parsed.rosterMoves : [],
    ...(parsed.kobeBaseVersion ? { kobeBaseVersion: parsed.kobeBaseVersion } : {}),
    ...(parsed.agendaDates && typeof parsed.agendaDates === 'object' ? { agendaDates: parsed.agendaDates } : {}),
  };
}

function loadInitialState(): LeagueLedgerState {
  try {
    const raw = localStorage.getItem(ERA.storageKey);
    if (raw) return normalizeState(JSON.parse(raw) as Partial<LeagueLedgerState>);

    // Jordan Era only: migrate saves from older app versions.
    const legacyRaw = ERA.legacyStorageKeys
      .map((k) => localStorage.getItem(k))
      .find((v): v is string => Boolean(v));
    if (!legacyRaw) return defaultState();

    const parsed = JSON.parse(legacyRaw) as Partial<LeagueLedgerState>;
    const hasDecisions = Object.keys(parsed.decisions ?? {}).length > 0;
    const migrated = normalizeState(parsed);
    if (!hasDecisions || parsed.activeSeason === '1992-93') migrated.activeSeason = ERA.startSeason;
    return migrated;
  } catch {
    return defaultState();
  }
}

/** What a wide screen opens on: League → Your save → Results, beside the Agenda. */
const LANDING = { tab: 'standings' as ActiveTab, landed: true };

export default function App({
  initialTab = 'history',
  initialToast = null,
  onTabChange,
}: { initialTab?: ActiveTab; initialToast?: string | null; onTabChange?: (tab: ActiveTab) => void } = {}) {
  const [state, setState] = useState<LeagueLedgerState>(loadInitialState);
  // PCs and landscape tablets: the full Agenda is a fixed column beside every section, so there is
  // no separate Agenda page there and the app opens on the results of your save (League).
  const isWide = useMediaQuery(WIDE_QUERY);
  const [{ tab: activeTab, landed }, setPlace] = useState<{ tab: ActiveTab; /** Opened by the app, not picked by you */ landed: boolean }>(() =>
    initialTab === 'history' && typeof window !== 'undefined' && window.matchMedia?.(WIDE_QUERY).matches
      ? LANDING
      : { tab: initialTab, landed: false }
  );
  const setActiveTab = useCallback((tab: ActiveTab) => setPlace({ tab, landed: false }), []);
  // A new visit starts the Standings view over, on the tab it was asked for (it may be open already).
  const [standingsVisit, setStandingsVisit] = useState(0);
  // The Agenda's standings card and the W-L in Game Day open the Standings tab.
  useEffect(() => {
    const open = () => {
      setActiveTab('standings');
      setStandingsVisit((n) => n + 1);
    };
    window.addEventListener(OPEN_STANDINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_STANDINGS_EVENT, open);
  }, []);

  useEffect(() => {
    if (isWide && activeTab === 'history') setPlace(LANDING);
  }, [isWide, activeTab]);
  const agendaColumnRef = useRef<HTMLDivElement>(null);
  // «See what’s missing» from the % in the Agenda column opens that list in Plantillas
  const [gapsRequest, setGapsRequest] = useState(0);
  const clearGapsRequest = useCallback(() => setGapsRequest(0), []);
  // Agenda page (header button): by date, your seasons, or your franchise's totals.
  const [agendaMode, setAgendaMode] = useState<AgendaMode>('date');
  const openAgenda = (mode: AgendaMode) => {
    setAgendaMode(mode);
    if (window.matchMedia?.(WIDE_QUERY).matches) agendaColumnRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    else setActiveTab('history');
  };
  const [selectedTeamFilter, setSelectedTeamFilter] = useState<string>('ALL');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [customTradeSeed, setCustomTradeSeed] = useState<CustomTradeSeed | null>(null);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(initialToast);
  const [installBannerDismissed, setInstallBannerDismissed] = useState(false);
  const { isInstallable, isInstalled, isIOS } = usePWAInstall();
  const { t, formatDate, showAllMoves, seasonShort } = usePrefs();

  // What is still to do this season, shown as badges on the navigation
  const liveRosters = useMemo(() => computeLeagueRosters(state, 'live'), [state]);
  const { leagueReality } = useLeagueReality(state, liveRosters);
  const realityPct = leagueReality?.pct ?? null;
  // Modern Era: rumors not seen yet put a dot on Traspasos when there is no trade count to show.
  // Rumors only count on the season being played (Modern Era 2026–27).
  const liveRumors = useNewRumors();
  const newRumors = hasLiveRumors(ERA.id, state.activeSeason) ? liveRumors : 0;
  const newRealResults = useNewRealResults(state.activeSeason);
  const navBadges = useMemo(() => {
    const badges = computeNavBadges(state, realityPct, showAllMoves);
    if (newRumors > 0 && !badges.queue) badges.queue = { dot: true, label: 'New rumors' };
    // The cup (Clasificación): real NBA results not seen yet.
    if (newRealResults > 0) badges.standings = { count: newRealResults, label: newRealResults === 1 ? '1 new real result' : '{n} new real results' };
    return badges;
  }, [state, realityPct, showAllMoves, newRumors, newRealResults]);
  // Traspasos on a given view: the Advisor (Agenda card) or the real trades (n remounts it there).
  const [tradesRequest, setTradesRequest] = useState<{ view: 'advisor' | 'done'; n: number } | null>(null);
  const openTrades = (view: 'advisor' | 'done', teamId = 'ALL') => {
    setSelectedTeamFilter(teamId);
    setTradesRequest((prev) => ({ view, n: (prev?.n ?? 0) + 1 }));
    setActiveTab('queue');
  };
  // Coming back to Traspasos later from the navigation opens the real trades again.
  useEffect(() => {
    if (activeTab !== 'queue') setTradesRequest(null);
  }, [activeTab]);

  useEffect(() => {
    try {
      localStorage.setItem(ERA.storageKey, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }, [state]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [activeTab]);
  // A reload with new data comes back to this tab; to the opening screen if you have not left it.
  useEffect(() => {
    onTabChange?.(landed ? 'history' : activeTab);
  }, [activeTab, landed, onTabChange]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const handleSetDecision = (tradeId: string, status: TradeDecisionStatus) => {
    setState((prev) => {
      const nextDecisions = { ...prev.decisions };
      const nextTimestamps = { ...prev.decisionTimestamps };
      if (status === 'pending') {
        delete nextDecisions[tradeId];
        delete nextTimestamps[tradeId];
      } else {
        nextDecisions[tradeId] = status;
        nextTimestamps[tradeId] = new Date().toISOString();
      }
      return {
        ...prev,
        decisions: nextDecisions,
        decisionTimestamps: nextTimestamps,
      };
    });
  };

  // Blank manual trade: its header button gave way to the Agenda (kept to bring it back later).
  const handleOpenBlankCustomTrade = () => {
    setCustomTradeSeed({
      teamAId: TEAM_MAP[selectedTeamFilter] ? selectedTeamFilter : 'CHI',
      season: state.activeSeason,
    });
    setCustomModalOpen(true);
  };

  const handleCustomizeHistoricalTrade = (trade: HistoricalTrade) => {
    setCustomTradeSeed(buildSeedFromHistoricalTrade(trade));
    setCustomModalOpen(true);
  };

  /** Advisor: the composer with the proposed offer, dated on your save's day. */
  const handlePrepareTrade = (seed: CustomTradeSeed) => {
    const day = state.agendaDates?.[state.activeSeason];
    setCustomTradeSeed({ season: state.activeSeason, ...(day ? { displayDate: formatDate(day) } : {}), ...seed });
    setCustomModalOpen(true);
  };

  const handleInitiateTradeForPlayer = (teamId: string, playerId: string) => {
    setCustomTradeSeed({
      teamAId: teamId,
      teamBId: teamId === 'CHI' ? 'NYK' : 'CHI',
      teamAOutgoingPlayerIds: [playerId],
      season: state.activeSeason,
    });
    setCustomModalOpen(true);
  };

  const handleSubmitCustomTrade = (
    trade: CustomTrade,
    basedOnHistoricalId?: string
  ) => {
    setState((prev) => {
      const nextDecisions = { ...prev.decisions };
      const nextTimestamps = { ...prev.decisionTimestamps };
      if (basedOnHistoricalId) {
        // Mark the original historical entry as skipped so it doesn't double-apply
        nextDecisions[basedOnHistoricalId] = 'skipped';
        nextTimestamps[basedOnHistoricalId] = new Date().toISOString();
      }
      return {
        ...prev,
        decisions: nextDecisions,
        decisionTimestamps: nextTimestamps,
        customTrades: [...prev.customTrades, trade],
      };
    });
    setToastMessage(t('Executed manual trade: {title}', { title: trade.title }));
  };

  const handleDeleteCustomTrade = (customTradeId: string) => {
    setState((prev) => ({
      ...prev,
      customTrades: prev.customTrades.filter((ct) => ct.id !== customTradeId),
    }));
    setToastMessage(t('Removed custom trade and recalculated rosters.'));
  };

  const handleExportJson = () => {
    // The ledger plus your Game Day (games, results, W-L, OVRs) and team, so another device gets it all.
    let myTeam: string | null = null;
    try {
      myTeam = localStorage.getItem(`ui-my-team-${ERA.id}`);
    } catch {
      /* ignore */
    }
    const gameDay = gameDayBackup(ERA.id);
    const standings = standingsBackup(ERA.id);
    const playoffs = playoffsBackup(ERA.id);
    const history = historyBackup(ERA.id);
    const backup = {
      ...state,
      ...(gameDay ? { gameDay } : {}),
      ...(standings ? { standings } : {}),
      ...(playoffs ? { playoffs } : {}),
      ...(history ? { history } : {}),
      ...(myTeam !== null ? { myTeam } : {}),
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${ERA.id}-era-save-${state.activeSeason}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setToastMessage(t('Exported league ledger backup.'));
  };

  const handleImportJson = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as Partial<LeagueLedgerState> & { gameDay?: unknown; myTeam?: unknown; standings?: unknown; playoffs?: unknown; history?: unknown };
        // Before the save itself: in the Current Season, the closed seasons say which ones exist.
        restoreHistoryBackup(ERA.id, parsed.history);
        if (ERA.id === 'modern') syncModernSeasons(parsed.activeSeason);
        setState(normalizeState(parsed));
        if (typeof parsed.myTeam === 'string') setStoredMyTeam(parsed.myTeam);
        const withGames = restoreGameDayBackup(ERA.id, parsed.gameDay);
        restoreStandingsBackup(ERA.id, parsed.standings);
        restorePlayoffsBackup(ERA.id, parsed.playoffs);
        setToastMessage(t(withGames ? 'Imported backup with your games and results.' : 'Imported league ledger backup.'));
      } catch {
        setToastMessage(t('Could not read backup file. Please select a valid JSON export.'));
      }
    };
    reader.readAsText(file);
  };

  const handleSetRetirementDecision = (
    retirementId: string,
    status: TradeDecisionStatus
  ) => {
    setState((prev) => {
      const nextDecisions = { ...(prev.retirementDecisions ?? {}) };
      const nextTimestamps = { ...(prev.retirementTimestamps ?? {}) };
      if (status === 'pending') {
        delete nextDecisions[retirementId];
        delete nextTimestamps[retirementId];
      } else {
        nextDecisions[retirementId] = status;
        nextTimestamps[retirementId] = new Date().toISOString();
      }
      return {
        ...prev,
        retirementDecisions: nextDecisions,
        retirementTimestamps: nextTimestamps,
      };
    });
  };

  const handleManualRetirePlayer = (playerId: string, teamId: string) => {
    const player = resolvePlayer(playerId, state.customPlayers);
    const displayDate = formatDate(new Date().toISOString());

    setState((prev) => ({
      ...prev,
      manualRetirements: {
        ...(prev.manualRetirements ?? {}),
        [playerId]: {
          playerId,
          season: prev.activeSeason,
          retiredFromTeamId: teamId,
          displayDate,
          note: t('Manually retired from {team} in {season}.', { team: teamId, season: prev.activeSeason }),
        },
      },
      retirementTimestamps: {
        ...(prev.retirementTimestamps ?? {}),
        [`manual:${playerId}`]: new Date().toISOString(),
      },
    }));
    setToastMessage(t('Retired {player} from {team}.', { player: player ? player.name : playerId, team: teamId }));
  };

  const handleRemoveManualRetirement = (playerId: string) => {
    const player = resolvePlayer(playerId, state.customPlayers);
    setState((prev) => {
      const nextManual = { ...(prev.manualRetirements ?? {}) };
      const nextTimestamps = { ...(prev.retirementTimestamps ?? {}) };
      delete nextManual[playerId];
      delete nextTimestamps[`manual:${playerId}`];
      return {
        ...prev,
        manualRetirements: nextManual,
        retirementTimestamps: nextTimestamps,
      };
    });
    setToastMessage(t('Restored {player} to active roster.', { player: player ? player.name : playerId }));
  };

  const handleRestoreRetiredPlayer = (entry: RetiredPlayerEntry) => {
    setState((prev) => {
      const nextManual = { ...(prev.manualRetirements ?? {}) };
      const nextDecisions = { ...(prev.retirementDecisions ?? {}) };
      const nextTimestamps = { ...(prev.retirementTimestamps ?? {}) };

      delete nextManual[entry.player.id];
      delete nextTimestamps[`manual:${entry.player.id}`];

      for (const ret of HISTORICAL_RETIREMENTS) {
        if (ret.playerId === entry.player.id && nextDecisions[ret.id] === 'executed') {
          delete nextDecisions[ret.id];
          delete nextTimestamps[ret.id];
        }
      }

      return {
        ...prev,
        manualRetirements: nextManual,
        retirementDecisions: nextDecisions,
        retirementTimestamps: nextTimestamps,
      };
    });
    setToastMessage(t('Restored {player} to {team}.', { player: entry.player.name, team: entry.retiredFromTeamId }));
  };

  const handleAddCustomPlayer = (player: Player) => {
    setState((prev) => ({
      ...prev,
      customPlayers: [...(prev.customPlayers ?? []), player],
    }));
    setToastMessage(t('Added {player} to {team}.', { player: player.name, team: player.originTeamId }));
  };

  const handleSetSigningDecision = (signingId: string, status: TradeDecisionStatus) => {
    setState((prev) => {
      const nextDecisions = { ...(prev.signingDecisions ?? {}) };
      const nextTimestamps = { ...(prev.signingTimestamps ?? {}) };
      if (status === 'pending') {
        delete nextDecisions[signingId];
        delete nextTimestamps[signingId];
      } else {
        nextDecisions[signingId] = status;
        nextTimestamps[signingId] = new Date().toISOString();
      }
      return { ...prev, signingDecisions: nextDecisions, signingTimestamps: nextTimestamps };
    });
  };

  const addRosterMove = (move: Omit<RosterMove, 'id' | 'createdAt' | 'season' | 'displayDate'>) => {
    const now = new Date();
    setState((prev) => ({
      ...prev,
      rosterMoves: [
        ...(prev.rosterMoves ?? []),
        {
          ...move,
          id: `move-${now.getTime()}-${move.playerId}`,
          createdAt: now.toISOString(),
          season: prev.activeSeason,
          displayDate: formatDate(now.toISOString()),
        },
      ],
    }));
  };

  const handleReleasePlayer = (playerId: string, teamId: string) => {
    const player = resolvePlayer(playerId, state.customPlayers);
    addRosterMove({ kind: 'release', playerId, teamId });
    setToastMessage(t('Released {player} from {team} to free agency.', { player: player ? player.name : playerId, team: teamId }));
  };

  const handleSignFreeAgent = (playerId: string, teamId: string, basedOnSigningId?: string) => {
    const player = resolvePlayer(playerId, state.customPlayers);
    const playerName = player ? player.name : playerId;

    // Signing from the Free Agents pool: link it to this season's pending historical signing, if any.
    if (!basedOnSigningId) {
      const historical = HISTORICAL_SIGNINGS.find(
        (sg) => sg.playerId === playerId && sg.season === state.activeSeason && !state.signingDecisions?.[sg.id]
      );
      if (historical?.toTeamId === teamId) {
        // Same move as history: mark the historical signing executed instead of adding a duplicate manual move.
        handleSetSigningDecision(historical.id, 'executed');
        setToastMessage(t('Signed {player} with {team} (real-life signing marked as executed).', { player: playerName, team: teamId }));
        return;
      }
      if (historical) basedOnSigningId = historical.id;
    }

    addRosterMove({ kind: 'sign', playerId, teamId, basedOnSigningId });
    if (basedOnSigningId) handleSetSigningDecision(basedOnSigningId, 'skipped');
    setToastMessage(t('Signed {player} with {team}.', { player: playerName, team: teamId }));
  };

  // One tap from "What's missing": release from his current team (if any) and sign with his real team.
  const handleBringToRealTeam = (playerId: string, fromTeamId: string | null, toTeamId: string) => {
    const player = resolvePlayer(playerId, state.customPlayers);
    const t0 = Date.now();
    setState((prev) => {
      const moves: RosterMove[] = [];
      const add = (kind: RosterMove['kind'], teamId: string, at: number) => {
        const iso = new Date(at).toISOString();
        moves.push({ kind, playerId, teamId, id: `move-${at}-${kind}-${playerId}`, createdAt: iso, season: prev.activeSeason, displayDate: formatDate(iso) });
      };
      if (fromTeamId) add('release', fromTeamId, t0);
      add('sign', toTeamId, t0 + 1);
      return { ...prev, rosterMoves: [...(prev.rosterMoves ?? []), ...moves] };
    });
    setToastMessage(
      fromTeamId
        ? t('Moved {player} from {from} to {to}.', { player: player ? player.name : playerId, from: fromTeamId, to: toTeamId })
        : t('Signed {player} with {team}.', { player: player ? player.name : playerId, team: toTeamId })
    );
  };

  const handleRemoveRosterMove = (moveId: string) => {
    setState((prev) => {
      const removed = (prev.rosterMoves ?? []).find((m) => m.id === moveId);
      const next = { ...prev, rosterMoves: (prev.rosterMoves ?? []).filter((m) => m.id !== moveId) };
      // Undoing a signing that replaced a historical one sends that historical signing back to pending.
      const linkedId = removed?.basedOnSigningId;
      if (linkedId && prev.signingDecisions?.[linkedId] === 'skipped') {
        const nextDecisions = { ...prev.signingDecisions };
        const nextTimestamps = { ...(prev.signingTimestamps ?? {}) };
        delete nextDecisions[linkedId];
        delete nextTimestamps[linkedId];
        next.signingDecisions = nextDecisions;
        next.signingTimestamps = nextTimestamps;
      }
      return next;
    });
    setToastMessage(t('Undid roster move and recalculated rosters.'));
  };

  const handleRemoveCustomPlayer = (playerId: string) => {
    setState((prev) => ({
      ...prev,
      customPlayers: (prev.customPlayers ?? []).filter((p) => p.id !== playerId),
    }));
    setToastMessage(t('Removed custom player.'));
  };

  const handleSelectSeason = (season: SeasonId) =>
    setState((prev) => ({ ...prev, activeSeason: season }));

  /** Agenda → Seasons: a season was closed (or corrected); goes on to the next one, if it asked to. */
  const handleAdvanceSeason = (closed: SeasonId, next: SeasonId | null) => {
    if (ERA.id === 'modern') syncModernSeasons(next);
    if (next) handleSelectSeason(next);
    setToastMessage(t('Season {season} saved.', { season: seasonShort(closed) }));
  };

  /** Agenda: the day the save is on, per season (null clears it). */
  const handleSetAgendaDay = (day: string | null) =>
    setState((prev) => {
      const next = { ...(prev.agendaDates ?? {}) };
      if (day) next[prev.activeSeason] = day;
      else delete next[prev.activeSeason];
      return { ...prev, agendaDates: next };
    });

  const handleAgendaDecision = (item: AgendaItem, status: TradeDecisionStatus) => {
    if (item.kind === 'trade') handleSetDecision(item.id, status);
    else if (item.kind === 'signing') handleSetSigningDecision(item.id, status);
    else handleSetRetirementDecision(item.id, status);
  };

  /** Open the move's own section, filtered to its team. */
  const handleOpenAgendaItem = (item: AgendaItem) => {
    if (item.kind === 'trade') {
      openTrades('done', item.move.teamsInvolved[0]);
    } else if (item.kind === 'signing') {
      setSelectedTeamFilter(item.move.toTeamId);
      setActiveTab('signings');
    } else {
      setSelectedTeamFilter(item.move.teamId);
      setActiveTab('retirements');
    }
  };

  const { resetEra } = useEraSwitch();
  const closeResetConfirm = useCallback(() => setResetConfirmOpen(false), []);
  // Erases this era's whole save (moves, Agenda day, Game Day, team) and goes back to the start screen.
  const handleConfirmReset = () => resetEra(ERA.id);

  return (
    <TeamLookProvider season={state.activeSeason}>
    <MyTeamProvider season={state.activeSeason}>
    <div id="top" className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        badges={navBadges}
        onOpenAgenda={() => openAgenda('date')}
        agendaOpen={activeTab === 'history'}
        mobileMenuOpen={mobileMenuOpen}
        onToggleMobileMenu={() => setMobileMenuOpen((prev) => !prev)}
        state={state}
        onSelectSeason={handleSelectSeason}
        onExportJson={handleExportJson}
        onImportJson={handleImportJson}
        onResetLedger={() => setResetConfirmOpen(true)}
      />
      <SeasonStrip
        state={state}
        onSelectSeason={handleSelectSeason}
        side={
          leagueReality && (
            <RealityStripGaps
              pending={leagueReality.pending}
              onOpenGaps={() => {
                setActiveTab('rosters');
                setGapsRequest((n) => n + 1);
              }}
            />
          )
        }
      >
        {leagueReality && <RealityStripMeter {...leagueReality} seasonText={isCurrentSeason(state.activeSeason) ? '' : seasonShort(realSeasonFor(state.activeSeason))} />}
      </SeasonStrip>

      <div className="flex-1 max-w-[1440px] w-full mx-auto flex">
        <Sidebar
          onExportJson={handleExportJson}
          onImportJson={handleImportJson}
          onResetLedger={() => setResetConfirmOpen(true)}
          onOpenEraSetup={() => {
            setActiveTab('timeline');
            setMobileMenuOpen(false);
          }}
          onOpenLog={() => {
            setActiveTab('log');
            setMobileMenuOpen(false);
          }}
          onOpenStandings={() => {
            setActiveTab('standings');
            setMobileMenuOpen(false);
          }}
          isOpenMobile={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 pb-[calc(6rem+var(--dock,0px))] lg:pb-8">
          {!isInstalled && (isInstallable || isIOS) && !installBannerDismissed && (
            <div className="lg:hidden mb-4 bg-white border border-slate-200 rounded-lg px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900">
                  {t('Install as Mobile App')}
                </div>
                <div className="text-[11px] text-slate-500 truncate">
                  {t('Works offline next to NBA 2K')}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <PWAInstallButton variant="compact" />
                <button
                  type="button"
                  onClick={() => setInstallBannerDismissed(true)}
                  aria-label={t('Dismiss install banner')}
                  className="min-w-9 min-h-9 inline-flex items-center justify-center rounded-md text-xs text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {t('Hide')}
                </button>
              </div>
            </div>
          )}
          {activeTab === 'queue' && (
            <TradeQueueView
              key={tradesRequest?.n ?? 0}
              initialView={tradesRequest?.view}
              state={state}
              selectedTeamFilter={selectedTeamFilter}
              onSelectTeamFilter={setSelectedTeamFilter}
              onSetDecision={handleSetDecision}
              onCustomizeTrade={handleCustomizeHistoricalTrade}
              onPrepareTrade={handlePrepareTrade}
              onSignFreeAgent={handleSignFreeAgent}
            />
          )}

          {activeTab === 'signings' && (
            <SigningQueueView
              state={state}
              selectedTeamFilter={selectedTeamFilter}
              onSelectTeamFilter={setSelectedTeamFilter}
              onSetSigningDecision={handleSetSigningDecision}
              onSignElsewhere={handleSignFreeAgent}
            />
          )}

          {activeTab === 'retirements' && (
            <RetirementQueueView
              state={state}
              selectedTeamFilter={selectedTeamFilter}
              onSelectTeamFilter={setSelectedTeamFilter}
              onSetRetirementDecision={handleSetRetirementDecision}
            />
          )}

          {activeTab === 'rosters' && (
            <LeagueRostersView
              state={state}
              initialTeamId={TEAM_MAP[selectedTeamFilter] ? selectedTeamFilter : 'ALL'}
              onInitiateTradeForPlayer={handleInitiateTradeForPlayer}
              onJumpToTeamTrades={(teamId) => {
                setSelectedTeamFilter(teamId);
                setActiveTab('queue');
              }}
              onJumpToTeamSignings={(teamId) => {
                setSelectedTeamFilter(teamId);
                setActiveTab('signings');
              }}
              onBringToRealTeam={handleBringToRealTeam}
              openGapsRequest={gapsRequest}
              onGapsRequestHandled={clearGapsRequest}
              onAddCustomPlayer={handleAddCustomPlayer}
              onRemoveCustomPlayer={handleRemoveCustomPlayer}
              onManualRetirePlayer={handleManualRetirePlayer}
              onReleasePlayer={handleReleasePlayer}
              onRestoreRetiredPlayer={handleRestoreRetiredPlayer}
            />
          )}

          {activeTab === 'freeAgents' && (
            <FreeAgentPool state={state} onSignFreeAgent={handleSignFreeAgent} />
          )}

          {activeTab === 'draft' && <DraftStars state={state} />}
          {activeTab === 'standings' && <StandingsView key={standingsVisit} state={state} onSetDay={handleSetAgendaDay} landed={landed} />}

          {activeTab === 'log' && (
            <TransactionLogView
              state={state}
              onSetDecision={handleSetDecision}
              onDeleteCustomTrade={handleDeleteCustomTrade}
              onSetRetirementDecision={handleSetRetirementDecision}
              onRemoveManualRetirement={handleRemoveManualRetirement}
              onSetSigningDecision={handleSetSigningDecision}
              onRemoveRosterMove={handleRemoveRosterMove}
              onGoToQueue={() => setActiveTab('queue')}
            />
          )}

          {activeTab === 'history' && (
            <AgendaPage
              mode={agendaMode}
              onModeChange={setAgendaMode}
              state={state}
              onSetDay={handleSetAgendaDay}
              onDecide={handleAgendaDecision}
              onOpenItem={handleOpenAgendaItem}
              onOpenSeason={(season) => {
                handleSelectSeason(season);
                openTrades('done', selectedTeamFilter);
              }}
              onAdvance={handleAdvanceSeason}
              onOpenGameDay={() => setActiveTab('gameDay')}
              onOpenAdvisor={() => openTrades('advisor')}
              onMovePlayer={handleBringToRealTeam}
            />
          )}
          {activeTab === 'gameDay' && <GameDayPage state={state} onBack={() => openAgenda('date')} onSetDay={handleSetAgendaDay} onMovePlayer={handleBringToRealTeam} />}
          {activeTab === 'timeline' && (
            <TimelineView
              state={state}
              onOpenHistory={() => openAgenda('seasons')}
            />
          )}
        </main>

        {/* PCs and landscape tablets: the full Agenda, fixed on the right of every section */}
        {isWide && (
          <aside
            aria-label={t('Season agenda')}
            className="relative w-[var(--agenda-w,360px)] xl:w-[var(--agenda-w,420px)] shrink-0 sticky top-[117px] self-start h-[calc(100dvh-117px)] flex flex-col border-l border-slate-200 bg-slate-50/60"
          >
            <AgendaResizer />
            <div ref={agendaColumnRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 pt-4 pb-8">
              <AgendaPage
                mode={agendaMode}
                onModeChange={setAgendaMode}
                state={state}
                onSetDay={handleSetAgendaDay}
                onDecide={handleAgendaDecision}
                onOpenItem={handleOpenAgendaItem}
                onOpenSeason={(season) => {
                  handleSelectSeason(season);
                  openTrades('done', selectedTeamFilter);
                }}
                onAdvance={handleAdvanceSeason}
                onOpenGameDay={() => setActiveTab('gameDay')}
                onOpenAdvisor={() => openTrades('advisor')}
                onMovePlayer={handleBringToRealTeam}
              />
            </div>
          </aside>
        )}
      </div>

      {/* Phones and tablets: the next Agenda task, docked above the bottom bar */}
      {activeTab !== 'history' && !isWide && (
        <NextUpStrip
          state={state}
          onDecide={handleAgendaDecision}
          onOpenItem={handleOpenAgendaItem}
          onOpenAgenda={() => openAgenda('date')}
        />
      )}

      {/* Mobile Fixed Thumb-Zone Navigation */}
      <MobileBottomNav activeTab={activeTab} onSelectTab={setActiveTab} badges={navBadges} />

      {/* Custom Trade Modal */}
      <CustomTradeModal
        isOpen={customModalOpen}
        state={state}
        seed={customTradeSeed}
        onClose={() => setCustomModalOpen(false)}
        onSubmitCustomTrade={handleSubmitCustomTrade}
      />

      {/* Reset the era (no window.confirm) */}
      {resetConfirmOpen && (
        <ResetEraDialog
          eraName={t(ERA.name)}
          startLabel={ERA.startLabel}
          onCancel={closeResetConfirm}
          onConfirm={handleConfirmReset}
        />
      )}

      <BackToTop />

      {/* Offline Connectivity Banner */}
      <OfflineIndicator />
      <UpdatePrompt />

      {/* Subtle Action Feedback Toast */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-[calc(5.5rem+var(--dock,0px)+env(safe-area-inset-bottom))] lg:bottom-5 left-4 right-20 lg:left-auto lg:right-5 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-md text-xs font-medium shadow-sm"
        >
          {toastMessage}
        </div>
      )}
    </div>
    </MyTeamProvider>
    </TeamLookProvider>
  );
}
