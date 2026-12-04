import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Users, Maximize2, Minimize2, QrCode, Wifi, Globe, X, GripVertical } from 'lucide-react';
import { Quiz, GameSession, Player, Question, type Team } from '../../types/quiz';
import { assignTeams } from '../../services/teams';
import { SharedDevice } from '../common/SharedDevice';
import { gameSync, ServerInfo } from '../../services/gameSync';
import { sounds } from '../../services/soundEffects';
import { QRCodeDisplay } from '../common/QRCodeDisplay';
import { JoinInstructions } from '../common/JoinInstructions';
import { getSessionJoinAddresses } from '../../utils/connectionUrl';
import { FinalPodium } from '../leaderboard/FinalPodium';
import { questionReport, reviewQuiz } from '../../services/gameReport';
import { isScored, type Choice } from '../../services/questionTypes';
import { applyPlayerAnswer, publicQuestion } from '../../services/sessionState';
import { HostVideoPlayer, type HostVideoControls } from '../video/HostVideoPlayer';
import { quizCheckpoints } from '../../services/videoQuiz';
import { useLanguage } from '../../context/LanguageContext';
import { QuriosoIcon } from '../common/QuriosoLogo';
import { useInternetSharing } from './useInternetSharing';
import { InternetSharingPanel } from './InternetSharingPanel';
import { lobbyTranslations } from '../../i18n/lobby';
import { fill } from '../../i18n/format';
import { gameExperienceTranslations } from '../../i18n/gameExperience';
import { sharingTranslations } from '../../i18n/internetSharing';
import { useFullscreen } from './useFullscreen';
import { useQuestionReports } from './useQuestionReports';
import { useBots } from './useBots';
import { useTeamEditing } from './useTeamEditing';
import { HostLobby } from './HostLobby';
import { HostCountdown } from './HostCountdown';
import { HostQuestion } from './HostQuestion';
import { HostQuestionResults } from './HostQuestionResults';
import { HostLeaderboard } from './HostLeaderboard';

interface HostScreenProps {
  quiz: Quiz;
  onExit: () => void;
  recoveredSession?: GameSession;
  /** Ends this game and opens the classroom review of the questions the class got wrong. */
  onReview?: (quiz: Quiz) => void;
}

export const HostScreen: React.FC<HostScreenProps> = ({ quiz: sourceQuiz, onExit, recoveredSession, onReview }) => {
  const isVideo = Boolean(sourceQuiz.videoConfig);
  // Runtime ordering only: saved quizzes and their question arrays are never changed.
  const quiz = useMemo(() => isVideo ? { ...sourceQuiz, questions: quizCheckpoints(sourceQuiz).map(cp => sourceQuiz.questions.find(q => q.id === cp.questionId)!) } : sourceQuiz, [sourceQuiz, isVideo]);
  const videoControls = useRef<HostVideoControls>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [videoQuestionsOpened, setVideoQuestionsOpened] = useState(recoveredSession?.videoQuestionsOpened || 0);
  const [recoveryWarning, setRecoveryWarning] = useState('');
  const [ending, setEnding] = useState(false);
  const endingRef = useRef(false);
  const lastVideoPublish = useRef(0);
  const writeVersion = useRef(0);
  const { t, language } = useLanguage();
  const lobby = lobbyTranslations[language];
  // Session initialization
  const [pin] = useState<string>(() => recoveredSession?.pin || gameSync.generatePin());
  const [status, setStatus] = useState<GameSession['status']>(recoveredSession?.status || 'lobby');
  const [players, setPlayers] = useState<Record<string, Player>>(recoveredSession?.players || {});
  const [teams, setTeams] = useState<Team[] | undefined>(recoveredSession?.teams);
  // Participants who joined from the same browser, as reported by the server: a hint, not a proof.
  const [sharedDevices, setSharedDevices] = useState<Record<string, string[]>>({});
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState<number>(recoveredSession?.currentQuestionIndex || 0);
  const [questionStartTime, setQuestionStartTime] = useState<number>(recoveredSession?.questionStartTime || 0);
  const [timeRemaining, setTimeRemaining] = useState<number>(recoveredSession?.timeRemaining || 20);
  const [currentAnswers, setCurrentAnswers] = useState<GameSession['answersForCurrentQuestion']>(recoveredSession?.answersForCurrentQuestion || {});
  const [countdownNum, setCountdownNum] = useState<number>(3);
  const [showQRModal, setShowQRModal] = useState<boolean>(false);
  const { screen, isFullscreen, fullscreenError, toggleFullscreen } = useFullscreen();
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
  const [selectedAddress, setSelectedAddress] = useState('');
  const sharing = useInternetSharing(pin);
  const sharingConsent = useRef(false);
  const [showSharing, setShowSharing] = useState(() => sharing.available && !recoveredSession);
  const sharingText = sharingTranslations[language];
  useEffect(() => { if (sharing.state.phase === 'active') setShowSharing(false); }, [sharing.state.phase]);
  const { reports, saveReports, forgetReports } = useQuestionReports(pin, Boolean(recoveredSession));
  const publicUrl = sharing.state.phase === 'active' && sharing.state.pin === pin ? sharing.state.url : undefined;
  const joinAddresses = getSessionJoinAddresses(window.location.origin, serverInfo, sharing.state, pin);
  const joinAddress = publicUrl || (joinAddresses.includes(selectedAddress) ? selectedAddress : joinAddresses[0] || '');
  const sharingBusy = ['downloading', 'connecting', 'reconnecting', 'stopping'].includes(sharing.state.phase);
  const sharingFailed = ['error', 'reconnecting'].includes(sharing.state.phase);
  const accessHelp = publicUrl ? sharingText.publicHelp : sharingFailed ? sharingText.failedHelp : sharingBusy ? sharingText.pendingHelp : sharingText.lanHelp;
  // Plain LAN needs no notice of its own: the empty lobby already says who can join. The switch at the top controls Cloudflare.
  const accessNotice = Boolean(publicUrl) || sharingFailed || sharingBusy;
  const joinInstructions = <JoinInstructions pin={pin} addresses={joinAddresses} address={joinAddress} onAddressChange={setSelectedAddress} />;

  const currentQuestion: Question | undefined = quiz.questions[currentQuestionIndex];
  const typeHint = currentQuestion && { multiple_select: lobby.hintMultipleSelect, poll: lobby.hintPoll, ordering: lobby.hintOrdering }[currentQuestion.type as string];
  const totalQuestions = quiz.questions.length;

  // Event callbacks always read the current snapshot, independent of React renders.
  const sessionRef = useRef<GameSession>(recoveredSession || {
    pin, quizId: quiz.id, quizTitle: quiz.title, mode: isVideo ? 'video' : 'standard', status: 'lobby',
    currentQuestionIndex: 0, questionStartTime: 0, timeRemaining: 20,
    players: {}, answersForCurrentQuestion: {}, totalQuestions,
  });
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const advancingRef = useRef(false);
  const broadcastCurrentSession = async (updatedPartial: Partial<GameSession> = {}) => {
    if (endingRef.current) return false;
    const version = ++writeVersion.current;
    const previous = sessionRef.current;
    const next = { ...previous, ...updatedPartial };
    sessionRef.current = next;
    setStatus(next.status);
    setPlayers(next.players);
    setTeams(next.teams);
    setCurrentQuestionIndex(next.currentQuestionIndex);
    setQuestionStartTime(next.questionStartTime);
    setCurrentAnswers(next.answersForCurrentQuestion);
    const accepted = await gameSync.createSessionOnServer(next, isVideo ? quiz : undefined, quiz);
    if (!accepted && isVideo) {
      const remote = await gameSync.fetchSessionFromServer(pin, true);
      if (version === writeVersion.current) {
        const recovered = remote || previous;
        sessionRef.current = recovered; setStatus(recovered.status); setPlayers(recovered.players); setTeams(recovered.teams);
        setCurrentQuestionIndex(recovered.currentQuestionIndex); setQuestionStartTime(recovered.questionStartTime);
        setCurrentAnswers(recovered.answersForCurrentQuestion);
      }
      setSyncError(lobby.syncError);
    } else if (accepted) setSyncError('');
    if (accepted && !gameSync.canRecoverPresenter(pin)) setRecoveryWarning(lobby.recoveryBlocked);
    return accepted;
  };

  // Removed on the server first, so the participant's device stops at once and no later snapshot restores them.
  const removePlayer = async (playerId: string) => {
    if (!await gameSync.removePlayer(pin, playerId)) { setSyncError(lobby.removeFailed); return; }
    const { [playerId]: _player, ...remaining } = sessionRef.current.players;
    const { [playerId]: _answer, ...answers } = sessionRef.current.answersForCurrentQuestion;
    await broadcastCurrentSession({ players: remaining, answersForCurrentQuestion: answers });
  };
  const removeButton = (player: Player) => <button type="button" onClick={() => void removePlayer(player.id)}
    aria-label={fill(lobby.removePlayer, { name: player.name || player.nickname })} title={fill(lobby.removePlayer, { name: player.name || player.nickname })}
    className="remove-player ml-auto shrink-0 rounded-lg p-1 text-muted hover:bg-rose-50 hover:text-rose-700"><X className="w-4 h-4" /></button>;

  // Fetch server info
  useEffect(() => {
    gameSync.getServerInfo().then((info) => {
      if (info) setServerInfo(info);
    });
  }, []);

  // Register session with backend and subscribe to incoming player events
  useEffect(() => {
    // Register on server
    gameSync.register(pin, 'host');
    if (!recoveredSession) broadcastCurrentSession({ status: 'lobby' });

    const unsubscribe = gameSync.subscribe((msg) => {
      if (msg.type === 'PLAYER_JOIN' && msg.pin === pin) {
        if (!sessionRef.current.players[msg.player.id]) {
          broadcastCurrentSession({ players: { ...sessionRef.current.players, [msg.player.id]: msg.player } });
          sounds.playSelect();
        }
      }
      if (msg.type === 'PLAYER_ANSWER' && msg.pin === pin) {
        if (!isVideo) handlePlayerAnswerReceived(msg.playerId, { optionId: msg.optionId, ...(msg.optionIds ? { optionIds: msg.optionIds } : {}) }, msg.timeTakenMs, msg.questionId, msg.questionStartTime, msg.roundId);
      }
      // Polling recovers joins/answers when the presenter's WebSocket is unavailable.
      if (msg.type === 'SESSION_STATE_UPDATE' && msg.session.pin === pin) {
        setSharedDevices(msg.sharedDevices ?? {});
        const remote = msg.session;
        const missing = Object.fromEntries(Object.entries(remote.players).filter(([id]) => !sessionRef.current.players[id]));
        if (Object.keys(missing).length) {
          broadcastCurrentSession({ players: { ...sessionRef.current.players, ...missing } });
        }
        if (isVideo) {
          setVideoQuestionsOpened(remote.videoQuestionsOpened || 0);
          if (remote.questionStartTime === sessionRef.current.questionStartTime && remote.currentQuestionIndex === sessionRef.current.currentQuestionIndex) {
            sessionRef.current = { ...sessionRef.current, roundId: remote.roundId, players: remote.players, answersForCurrentQuestion: remote.answersForCurrentQuestion };
            setPlayers(remote.players); setCurrentAnswers(remote.answersForCurrentQuestion);
          }
          return;
        }
        if (remote.questionStartTime === sessionRef.current.questionStartTime) {
          for (const [id, answer] of Object.entries(remote.answersForCurrentQuestion)) {
            // Graded answers carry points, even a poll's zero: only ungraded receipts are scored here.
            if (answer.pointsEarned === undefined) {
              handlePlayerAnswerReceived(id, { optionId: answer.optionId, ...(answer.optionIds ? { optionIds: answer.optionIds } : {}) }, answer.timeTakenMs, answer.questionId, remote.questionStartTime, remote.roundId);
            }
          }
        }
      }

      if (msg.type === 'REQUEST_SESSION_SYNC' && msg.pin === pin) {
        broadcastCurrentSession();
      }
    });

    if (recoveredSession) void gameSync.fetchSessionFromServer(pin, true);
    return () => {
      unsubscribe();
      if (countdownRef.current) clearInterval(countdownRef.current);
      gameSync.unregister(pin);
    };
  }, [pin]);

  const handlePlayerAnswerReceived = (playerId: string, choice: Choice, timeTakenMs: number, questionId?: string, acceptedRound?: number, roundId?: string) => {
    const current = sessionRef.current;
    if ((acceptedRound !== undefined && acceptedRound !== current.questionStartTime) ||
        (roundId !== undefined && roundId !== gameSync.getRoundId(pin))) return;
    // A server-accepted answer can arrive while the presenter was offline or already showing results.
    const scoring = acceptedRound !== undefined && current.status !== 'question' ? { ...current, status: 'question' as const } : current;
    const next = applyPlayerAnswer(scoring, quiz, {
      playerId, ...choice, timeTakenMs,
      questionId: questionId || quiz.questions[current.currentQuestionIndex]?.id,
    });
    if (next === scoring) return;
    sounds.playSelect();
    broadcastCurrentSession({ ...next, status: current.status });
  };

  const teamEditing = useTeamEditing({
    teams, teamNames: lobby.teamNames, snapshot: () => sessionRef.current, publish: broadcastCurrentSession });
  const { draggedPlayerId, setDraggedPlayerId, moveToTeam, startPlayerDrag } = teamEditing;
  const { addBot: handleAddBot } = useBots({
    pin, isVideo, status, questionIndex: currentQuestionIndex, question: currentQuestion, players,
    currentPlayers: () => sessionRef.current.players,
    addPlayers: next => void broadcastCurrentSession({ players: next }),
    answer: handlePlayerAnswerReceived });

  const handleExit = async (then: () => void = onExit) => {
    if (endingRef.current) return;
    endingRef.current = true;
    videoControls.current?.pause();
    setEnding(true);
    await sharing.release();
    await gameSync.removeSession(pin);
    forgetReports();
    then();
  };

  // A question's result is recorded when it closes, and updated by answers accepted while its results are shown.
  useEffect(() => {
    if (status !== 'question_results') return;
    const report = questionReport(quiz, currentQuestionIndex, sessionRef.current);
    if (report && JSON.stringify(report) !== JSON.stringify(reports[report.questionId])) saveReports({ ...reports, [report.questionId]: report });
  }, [status, currentQuestionIndex, currentAnswers]);
  const reportList = Object.values(reports);
  const review = onReview ? reviewQuiz(sourceQuiz, reportList, fill(lobby.reviewTitle, { title: sourceQuiz.title })) : undefined;

  const playerCard = (player: Player) => <div key={player.id}
    className={`bg-surface-soft hover:bg-surface-hover border border-line p-3 rounded-xl flex items-center gap-2.5 transition transform hover:-translate-y-0.5 shadow-md ${draggedPlayerId === player.id ? 'opacity-50' : ''}`}>
    {teams && <button type="button" draggable aria-label={fill(lobby.dragPlayer, { name: player.name || player.nickname })}
      title={lobby.dragPlayerHint} onDragStart={event => startPlayerDrag(event, player)} onDragEnd={() => setDraggedPlayerId(undefined)}
      className="shrink-0 cursor-grab touch-none text-muted active:cursor-grabbing"><GripVertical className="w-4 h-4" aria-hidden="true" /></button>}
    <span className="text-2xl">{player.avatar}</span>
    <span className="font-bold text-xs text-ink truncate">{player.name}</span>
    <SharedDevice others={sharedDevices[player.id]} players={players} />
    {teams && <select aria-label={fill(lobby.teamOf, { name: player.name || player.nickname })} value={player.teamId ?? ''} onChange={event => moveToTeam(player.id, event.target.value)}
      className="ml-auto min-w-0 max-w-24 rounded-lg border border-line bg-white text-xs">
      <option value="">{lobby.noTeam}</option>
      {teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
    </select>}
    {removeButton(player)}
  </div>;

  const handleStartCountdown = () => {
    if (countdownRef.current) return;
    // Everyone plays in a team: whoever has none joins the smallest.
    if (sessionRef.current.teams && status === 'lobby') void broadcastCurrentSession({ players: assignTeams(sessionRef.current.players, sessionRef.current.teams) });
    if (isVideo && document.fullscreenElement !== screen.current) toggleFullscreen();
    sounds.playCountdown();
    setStatus('countdown');
    setCountdownNum(3);
    broadcastCurrentSession({ status: 'countdown' });

    let count = 3;
    const interval = setInterval(() => {
      count -= 1;
      if (count > 0) {
        setCountdownNum(count);
        sounds.playCountdown();
      } else {
        clearInterval(interval);
        countdownRef.current = null;
        if (isVideo) void broadcastCurrentSession({ status: 'video' }).then(ok => { if (ok) void videoControls.current?.resume(); });
        else handleStartQuestion(0);
      }
    }, 1000);
    countdownRef.current = interval;
  };

  // Start question
  const handleStartQuestion = (qIndex: number, videoTime?: number, ended = false) => {
    const targetQ = quiz.questions[qIndex];
    if (!targetQ) return Promise.resolve(false);

    setCurrentQuestionIndex(qIndex);
    setStatus('question');
    setCurrentAnswers({});
    const now = Date.now();
    setQuestionStartTime(now);
    setTimeRemaining(targetQ.timeLimit);

    sounds.playSelect();

    return broadcastCurrentSession({
      status: 'question',
      ...(isVideo ? { videoState: { currentTime: videoTime ?? sessionRef.current.videoState?.currentTime ?? 0, isPlaying: false, activeCheckpointIndex: qIndex, ended } } : {}),
      currentQuestionIndex: qIndex,
      currentQuestion: publicQuestion(quiz, qIndex),
      questionStartTime: now,
      timeRemaining: targetQ.timeLimit,
      answersForCurrentQuestion: {},
    });
  };

  // Timer loop during question
  useEffect(() => {
    if (status !== 'question' || !currentQuestion) return;

    const timer = setInterval(() => {
      const remaining = gameSync.remainingQuestionSeconds(pin, sessionRef.current.questionStartTime, currentQuestion.timeLimit);
      setTimeRemaining(remaining);
      if (remaining === 0) {
        clearInterval(timer);
        sounds.playTimesUp();
        handleShowQuestionResults();
      } else if (remaining <= 5) {
        sounds.playTick();
      }
    }, 250);

    return () => clearInterval(timer);
  }, [status, currentQuestionIndex]);

  // Show question results
  const handleShowQuestionResults = () => {
    setStatus('question_results');
    sounds.playCorrect();
    broadcastCurrentSession({ status: 'question_results' });
  };

  // Show leaderboard
  const handleShowLeaderboard = () => {
    setStatus('leaderboard');
    broadcastCurrentSession({ status: 'leaderboard' });
  };

  // Next question or finish
  const settleCurrentRound = async () => {
    if (!await gameSync.flushSession()) return false;
    const remote = await gameSync.fetchSessionFromServer(pin, true);
    if (!remote || remote.questionStartTime !== sessionRef.current.questionStartTime) return false;
    // Polling above dispatches all accepted, not-yet-graded answers before the next question can start.
    return gameSync.flushSession();
  };
  const handleNextStep = async () => {
    if (advancingRef.current) return;
    advancingRef.current = true;
    try {
      if (!await settleCurrentRound()) return;
      if (isVideo) {
        if (await broadcastCurrentSession({ status: 'video' })) await videoControls.current?.resume();
      } else if (currentQuestionIndex + 1 < totalQuestions) await handleStartQuestion(currentQuestionIndex + 1);
      else await handleFinishQuiz();
    } finally { advancingRef.current = false; }
  };

  // Finish quiz
  const handleFinishQuiz = () => {
    setStatus('finished');
    return broadcastCurrentSession({ status: 'finished' });
  };

  const playerCount = Object.keys(players).length;
  const answersCount = Object.keys(currentAnswers).length;

  useEffect(() => {
    if (status === 'question' && playerCount > 0 && answersCount === playerCount) {
      handleShowQuestionResults();
    }
  }, [status, playerCount, answersCount]);

  return (
    <div ref={screen} className="host-screen bg-qurioso-canvas text-ink flex flex-col select-none" data-phase={status} data-mode={isVideo ? 'video' : 'standard'}>
      {/* Top Host Bar */}
      <header className="host-header px-4 py-2 bg-white backdrop-blur-md border-b border-line flex items-center justify-between z-20">
        <div className="flex items-center gap-3">
          <QuriosoIcon size={38} variant="contained" />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-sm md:text-base text-ink tracking-tight">
                {quiz.title}
              </span>
              <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-surface-soft text-petrolio border border-line">
                {status === 'lobby' ? (isVideo ? lobby.lobbyVideo : lobby.lobbyClassic) : `${status === 'video' ? lobby.videoPrefix : ''}${currentQuestionIndex + 1} / ${totalQuestions}`}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted">
              <span className="flex items-center gap-1">
                <Users className="w-3.5 h-3.5 text-accent-ink" />
                <span className="font-bold text-ink">{playerCount}</span> {t.connectedParticipants || 'Partecipanti'}
              </span>
              <span>•</span>
              <span className="flex items-center gap-1">
                <Wifi className="w-3.5 h-3.5 text-emerald-700" />
                <span className="text-emerald-700 font-medium">{lobby.serverActive}</span>
              </span>
            </div>
          </div>
        </div>

        {/* PIN Banner & Action controls */}
        <div className="flex flex-wrap items-center gap-2">
          {sharing.available && !isFullscreen && <div className="flex items-center gap-2" data-sharing-controls>
            <span role="status" className="hidden lg:inline text-xs font-bold text-petrolio">{sharingText[sharing.state.phase]}{sharing.state.phase === 'downloading' && sharing.state.progress !== undefined ? ` · ${sharing.state.progress}%` : ''}</span>
            <button type="button" role="switch" aria-checked={Boolean(publicUrl)} aria-label={sharingText.title} disabled={sharing.state.phase === 'stopping'} data-sharing-phase={sharing.state.phase}
              onClick={() => { if (publicUrl || sharingBusy) void sharing.stop(); else if (sharingConsent.current && sharing.state.phase === 'idle') void sharing.start(); else setShowSharing(true); }} title={publicUrl || sharingBusy ? sharingText.stop : sharingText.start}
              className={`inline-flex items-center gap-2 rounded-full border-2 px-2 py-1 font-bold text-xs ${publicUrl ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : sharingFailed ? 'border-rose-400 bg-rose-50 text-rose-900' : 'border-line bg-surface-soft text-petrolio'}`}>
              <Globe size={16} className="hidden sm:block" /><span className="hidden lg:inline">Cloudflare</span><span aria-hidden="true" className={`relative w-11 h-6 rounded-full ${publicUrl ? 'bg-emerald-600' : sharingBusy ? 'bg-amber-500 animate-pulse' : 'bg-gray-400'}`}><span className={`absolute top-0.5 h-5 w-5 bg-white rounded-full shadow transition-transform ${publicUrl ? 'translate-x-5 left-0.5' : 'left-0.5'}`} /></span><span className="hidden sm:inline">{publicUrl ? 'ON' : 'OFF'}</span>
            </button>
          </div>}
          {/* In the lobby the large PIN box already shows it. */}
          {status !== 'lobby' && <div className="bg-surface-soft px-2 sm:px-4 py-1.5 rounded-xl border-2 border-petrolio flex items-center gap-2.5">
            <span className="text-[11px] font-bold uppercase text-muted tracking-wider">PIN:</span>
            <span className="font-mono font-black text-xl md:text-2xl text-ink tracking-widest">{pin}</span>
          </div>}

          <button
            onClick={() => setShowQRModal(true)}
            className="p-2 rounded-xl bg-surface-soft hover:bg-surface-hover text-muted hover:text-ink border border-line transition cursor-pointer"
            title="Mostra QR Code Ingrandito"
          >
            <QrCode className="w-4 h-4 text-accent-ink" />
          </button>

          <button
            onClick={toggleFullscreen}
            className="p-2 rounded-xl bg-surface-soft hover:bg-surface-hover text-muted hover:text-ink border border-line transition cursor-pointer"
            title={isFullscreen ? gameExperienceTranslations[language].exitFull : gameExperienceTranslations[language].full}
            aria-label={isFullscreen ? gameExperienceTranslations[language].exitFull : gameExperienceTranslations[language].full}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          <button
            onClick={() => void handleExit()}
            disabled={ending}
            className="px-3 py-1.5 rounded-xl bg-surface-soft hover:bg-surface-hover text-xs font-semibold text-muted transition cursor-pointer border border-line"
          >
            {t.exit || 'Esci'}
          </button>
        </div>
      </header>

      {/* Main Stage View */}
      <main className="host-stage flex-1 flex flex-col items-center p-3 relative">
        {recoveredSession && <p role="status" className="text-petrolio mb-4">{fill(lobby.recovered, { pin })} {isVideo ? lobby.recoveredVideo : lobby.recoveredGame}</p>}
        {recoveryWarning && <p role="status" className="text-muted mb-4">{recoveryWarning}</p>}
        {fullscreenError && <p role="status" className="text-petrolio">{gameExperienceTranslations[language].fullError}</p>}
        {syncError && <p role="alert" className="text-rose-700 mb-4">{syncError}</p>}
        {isVideo && <div className={status === 'finished' ? 'hidden' : 'host-video w-full flex justify-center'}>
          <HostVideoPlayer ref={videoControls} language={language} onToggleFullscreen={toggleFullscreen} isFullscreen={isFullscreen} quiz={quiz} status={status} openedQuestions={videoQuestionsOpened} initialPlayback={recoveredSession?.videoState} onReady={setVideoReady}
            onCheckpoint={handleStartQuestion} onFinish={async () => { if (!await settleCurrentRound()) return false; return handleFinishQuiz(); }}
            onSourceChange={async selection => {
              if (!await gameSync.savePresenterVideoSource(pin, selection)) setRecoveryWarning(lobby.sourceNotSaved);
              await broadcastCurrentSession({ videoState: { currentTime: 0, isPlaying: false, ended: false, activeCheckpointIndex: sessionRef.current.currentQuestionIndex } });
            }}
            onPlayback={(currentTime, isPlaying, ended = false, force = false) => {
              const previous = sessionRef.current.videoState;
              if (sessionRef.current.status !== 'video') return;
              const now = performance.now();
              if (!force && previous?.isPlaying === isPlaying && previous?.ended === ended && now - lastVideoPublish.current < 2000) return;
              lastVideoPublish.current = now;
              void broadcastCurrentSession({ videoState: { currentTime, isPlaying, ended, activeCheckpointIndex: sessionRef.current.currentQuestionIndex } });
            }} />
        </div>}
        {/* LOBBY VIEW */}
        {status === 'lobby' && (
          <HostLobby lobby={lobby} pin={pin} isVideo={isVideo} videoReady={videoReady} players={players} teams={teams} joinInstructions={joinInstructions} joinAddress={joinAddress}
            access={{ kind: publicUrl ? 'public' : 'lan', failed: sharingFailed, notice: accessNotice, title: publicUrl ? sharingText.publicAccess : sharingText.lanAccess, help: accessHelp }}
            team={teamEditing} renderPlayer={playerCard} onStart={handleStartCountdown} onAddBot={handleAddBot} />
        )}

        {recoveredSession && status === 'countdown' && <button className="btn-primary rounded-xl px-6 py-3" onClick={handleStartCountdown}>{lobby.resumeStart}</button>}
        {/* COUNTDOWN VIEW */}
        {status === 'countdown' && (
          <HostCountdown lobby={lobby} count={countdownNum} />
        )}

        {/* ACTIVE QUESTION VIEW */}
        {status === 'question' && currentQuestion && (
          <HostQuestion lobby={lobby} language={language} question={currentQuestion} index={currentQuestionIndex} total={totalQuestions} timeRemaining={timeRemaining}
            answersCount={answersCount} playerCount={playerCount} typeHint={typeHint} onClose={handleShowQuestionResults} />
        )}

        {/* QUESTION RESULTS VIEW */}
        {status === 'question_results' && currentQuestion && (
          <HostQuestionResults lobby={lobby} question={currentQuestion} index={currentQuestionIndex} answers={currentAnswers} playerCount={playerCount} typeHint={typeHint}
            showExplanation={quiz.settings.showExplanation} onNext={handleShowLeaderboard} />
        )}

        {/* LEADERBOARD VIEW */}
        {status === 'leaderboard' && (
          <HostLeaderboard lobby={lobby} players={players} teams={teams} index={currentQuestionIndex} total={totalQuestions} isVideo={isVideo} removeButton={removeButton} onNext={handleNextStep} />
        )}

        {/* FINISHED PODIUM VIEW */}
        {status === 'finished' && (
          <div className="w-full max-w-4xl">
            <FinalPodium
              players={players}
              totalQuestions={quiz.questions.filter(isScored).length}
              reports={reportList}
              teams={teams}
              onReview={review && onReview ? () => void handleExit(() => onReview(review)) : undefined}
              onRestart={() => {
                saveReports({});
                setStatus('lobby');
                setCurrentQuestionIndex(0);
                setCurrentAnswers({});
                broadcastCurrentSession({ status: 'lobby', currentQuestionIndex: 0, currentQuestion: undefined, questionStartTime: 0, answersForCurrentQuestion: {}, ...(isVideo ? { videoState: { currentTime: 0, isPlaying: false, activeCheckpointIndex: 0, ended: false } } : {}) });
              }}
              onExit={() => void handleExit()}
            />
          </div>
        )}
      </main>

      {showSharing && sharing.available && <InternetSharingPanel state={sharing.state} onStart={() => { sharingConsent.current = true; setShowSharing(false); void sharing.start(); }} onStop={() => void sharing.stop()} onClose={() => setShowSharing(false)} />}
      {/* Enlarged QR Code Modal */}
      {showQRModal && (
        <div className="fixed inset-0 bg-petrolio/15 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" aria-label={lobby.howToJoin} className="host-join-modal bg-white border-2 border-line rounded-3xl p-5 max-w-2xl w-full flex flex-col gap-3 shadow-lg relative">
            <button
              aria-label={lobby.closeJoin} onClick={() => setShowQRModal(false)}
              className="absolute top-4 right-4 p-2 rounded-xl bg-surface-soft text-muted hover:text-ink cursor-pointer"
            >
              ✕
            </button>
            {joinInstructions}
            <div className="flex justify-center"><QRCodeDisplay pin={pin} baseUrl={joinAddress} size={190} showDetails={false} /></div>
          </div>
        </div>
      )}
    </div>
  );
};
