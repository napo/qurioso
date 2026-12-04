import React from 'react';
import type { LobbyText } from '../../i18n/lobby';
import { Bot, Play, Shuffle, Smartphone, Users } from 'lucide-react';
import type { Player, Team } from '../../types/quiz';
import { fill } from '../../i18n/format';
import { OPTION_COLORS } from '../../utils/quizStyles';
import { QRCodeDisplay } from '../common/QRCodeDisplay';
import type { useTeamEditing } from './useTeamEditing';

interface HostLobbyProps {
  lobby: LobbyText;
  pin: string;
  isVideo: boolean;
  videoReady: boolean;
  players: Record<string, Player>;
  teams?: Team[];
  joinInstructions: React.ReactNode;
  joinAddress: string;
  /** How participants can reach the game, as a headline and a help line; the headline appears only when `accessNotice` is set. */
  access: { kind: 'public' | 'lan'; failed: boolean; notice: boolean; title: string; help: string };
  team: ReturnType<typeof useTeamEditing>;
  renderPlayer: (player: Player) => React.ReactNode;
  onStart: () => void;
  onAddBot: () => void;
}

export const HostLobby: React.FC<HostLobbyProps> = ({ lobby, pin, isVideo, videoReady, players, teams, joinInstructions, joinAddress, access, team, renderPlayer, onStart, onAddBot }) => {
  const playerCount = Object.keys(players).length;
  const { teamNameDrafts, setTeamNameDrafts, changeTeams, renameTeam, randomizeTeams, dropPlayer } = team;
  const publicUrl = access.kind === 'public', sharingFailed = access.failed, accessNotice = access.notice, accessHelp = access.help;
  return (
    <div className="w-full max-w-none flex flex-col items-center">
      <div className="host-lobby-banner w-full grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto] gap-4 items-center bg-white border-2 border-line rounded-2xl p-4 shadow-lg mb-3">
        <div className="min-w-0 space-y-3">
          <div data-session-access={publicUrl ? 'public' : 'lan'} role="status" aria-live="polite" className={accessNotice ? `rounded-xl border px-3 py-2 ${publicUrl ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : sharingFailed ? 'border-rose-300 bg-rose-50 text-rose-900' : 'border-line bg-surface-soft text-petrolio'}` : undefined}>
            {accessNotice && <><p className="font-black">{access.title}</p>
            <p className="text-sm">{accessHelp}</p></>}
          </div>
          {joinInstructions}
          {/* Host Controls */}
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              onClick={onStart}
              disabled={playerCount === 0 || (isVideo && !videoReady)}
              className="btn-primary px-8 py-3.5 rounded-2xl font-black text-base flex items-center gap-2.5 shadow-md transition cursor-pointer"
            >
              <Play className="w-5 h-5 fill-current" />
              <span>{isVideo ? lobby.startVideo : lobby.start}</span>
            </button>

            <label className="flex items-center gap-2 text-sm font-bold text-petrolio">{lobby.teams}
              <select value={teams?.length ?? 0} onChange={event => changeTeams(Number(event.target.value))} className="rounded-lg border border-line bg-white px-2 py-1 text-ink">
                <option value={0}>{lobby.noTeams}</option>
                {[2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            {teams && <p className="w-full text-xs text-muted">{lobby.teamsHint}</p>}
            <button
              onClick={onAddBot}
              className="btn-quiet px-2 py-3 text-sm flex items-center gap-2 cursor-pointer"
              title={lobby.botsTitle}
            >
              <Bot className="w-4 h-4" />
              <span>{lobby.addBots}</span>
            </button>
            {(playerCount === 0 || (isVideo && !videoReady)) && <p className="w-full text-sm text-muted">{playerCount === 0 ? lobby.waitPlayer : lobby.waitVideo}</p>}
          </div>
        </div>

        {/* QR Code Presentation */}
        <div className="host-lobby-qr flex flex-col items-center justify-center gap-2">
          <p className="font-bold text-petrolio">{lobby.orScan}</p>
          <QRCodeDisplay pin={pin} baseUrl={joinAddress} size={190} showDetails={false} />
          <p className="text-sm text-muted">{lobby.pinFilled}</p>
        </div>
      </div>

      {/* Players Lobby Wall */}
      <div className="host-lobby-players w-full bg-white border border-line rounded-2xl p-3">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-line">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-accent-ink" />
            <h3 className="font-bold text-ink text-base">
              {fill(lobby.lobbyPlayers, { count: playerCount })}
            </h3>
          </div>
          <div className="flex items-center gap-3">
            {playerCount === 0 && <span className="text-xs text-muted animate-pulse">{lobby.waitingPlayers}</span>}
            {teams && <button type="button" onClick={randomizeTeams} disabled={playerCount === 0}
              className="btn-quiet px-3 py-2 text-sm flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed">
              <Shuffle className="w-4 h-4" aria-hidden="true" />
              <span>{lobby.randomizeTeams}</span>
            </button>}
          </div>
        </div>

        {playerCount === 0 ? (
          <div className="py-2 flex flex-col items-center justify-center text-center text-muted">
            <div className="hidden">
              <Smartphone className="w-8 h-8 text-accent-ink animate-bounce" />
            </div>
            <p className="font-semibold text-ink">{lobby.noPlayers}</p>
            {!accessNotice && <p className="text-xs text-muted mt-1 max-w-sm">{accessHelp}</p>}
          </div>
        ) : (
          teams ? <div className="host-team-list grid gap-3 md:grid-cols-2">
            {[...teams.map(team => ({ key: team.id, team, members: Object.values(players).filter(player => player.teamId === team.id) })),
              { key: 'none', team: undefined, members: Object.values(players).filter(player => !player.teamId || !teams.some(team => team.id === player.teamId)) }]
              .map(group => <section key={group.key} aria-label={group.team?.name ?? lobby.noTeam}
                onDragOver={event => event.preventDefault()} onDrop={event => dropPlayer(event, group.team?.id ?? '')}
                className={`rounded-xl border-2 p-2 ${group.team ? OPTION_COLORS[group.team.color].border : 'border-dashed border-line'}`}>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <h4 className="font-black text-sm text-ink">{group.team?.name ?? lobby.noTeam} · {fill(lobby.teamMembers, { n: group.members.length })}</h4>
                  {group.team && <form className="flex min-w-0 items-center gap-1" onSubmit={event => {
                    event.preventDefault();
                    renameTeam(group.team!.id, teamNameDrafts[group.team!.id] ?? group.team!.name);
                  }}>
                    <input aria-label={fill(lobby.teamName, { name: group.team.name })} maxLength={40} required value={teamNameDrafts[group.team.id] ?? group.team.name}
                      onChange={event => setTeamNameDrafts(previous => ({ ...previous, [group.team!.id]: event.target.value }))}
                      className="w-28 min-w-0 rounded-lg border border-line bg-white px-2 py-1 text-xs font-normal" />
                    <button type="submit" className="rounded-lg border border-line bg-white px-2 py-1 text-xs font-bold">{lobby.saveTeamName}</button>
                  </form>}
                </div>
                <div className="host-player-list grid grid-cols-1 sm:grid-cols-2 gap-2">{group.members.map(renderPlayer)}</div>
                {!group.members.length && <p className="py-2 text-center text-xs text-muted">{lobby.dropPlayerHere}</p>}
              </section>)}
          </div> : <div className="host-player-list grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
            {Object.values(players).map(renderPlayer)}
          </div>
        )}
      </div>
    </div>
  );
};
