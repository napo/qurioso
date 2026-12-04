import React, { useEffect, useState } from 'react';
import type { GameSession, Player, Team } from '../../types/quiz';
import { makeTeams, randomlyAssignTeams } from '../../services/teams';

interface TeamOptions {
  teams: Team[] | undefined;
  teamNames: Record<Team['color'], string>;
  snapshot: () => GameSession;
  publish: (changes: Partial<GameSession>) => Promise<boolean>;
}

/** The presenter's team set-up in the lobby: how many teams, who is in which, names, and dragging participants. */
export function useTeamEditing({ teams, teamNames, snapshot, publish }: TeamOptions) {
  const [teamNameDrafts, setTeamNameDrafts] = useState<Record<string, string>>({});
  const [draggedPlayerId, setDraggedPlayerId] = useState<string>();
  useEffect(() => {
    setTeamNameDrafts(Object.fromEntries((teams ?? []).map(team => [team.id, team.name])));
  }, [teams]);

  /** Teams for this game, or none. Participants of a removed team are left without one until the start. */
  const changeTeams = (count: number) => {
    const next = count ? makeTeams(count, teamNames) : undefined, ids = new Set(next?.map(team => team.id));
    const players = Object.fromEntries(Object.entries(snapshot().players).map(([id, { teamId, ...player }]) =>
      [id, teamId && ids.has(teamId) ? { ...player, teamId } : player]));
    void publish({ teams: next, players });
  };
  const moveToTeam = (playerId: string, teamId: string) => {
    const current = snapshot().players, player = current[playerId];
    if (!player) return;
    const { teamId: _previousTeam, ...unassigned } = player;
    void publish({ players: { ...current, [playerId]: teamId ? { ...player, teamId } : unassigned } });
  };
  const renameTeam = (teamId: string, name: string) => {
    const clean = name.trim(), current = snapshot().teams;
    if (!clean || !current) return;
    void publish({ teams: current.map(team => team.id === teamId ? { ...team, name: clean } : team) });
  };
  const randomizeTeams = () => {
    const current = snapshot();
    if (current.teams) void publish({ players: randomlyAssignTeams(current.players, current.teams) });
  };
  const startPlayerDrag = (event: React.DragEvent, player: Player) => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', player.id);
    setDraggedPlayerId(player.id);
  };
  const dropPlayer = (event: React.DragEvent, teamId: string) => {
    event.preventDefault();
    const playerId = event.dataTransfer.getData('text/plain') || draggedPlayerId;
    if (playerId) moveToTeam(playerId, teamId);
    setDraggedPlayerId(undefined);
  };
  return { teamNameDrafts, setTeamNameDrafts, draggedPlayerId, setDraggedPlayerId, changeTeams, moveToTeam, renameTeam, randomizeTeams, startPlayerDrag, dropPlayer };
}
