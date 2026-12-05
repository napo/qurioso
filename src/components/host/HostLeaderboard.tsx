import React from 'react';
import type { LobbyText } from '../../i18n/lobby';
import { ArrowRight, Trophy } from 'lucide-react';
import type { Player, Team } from '../../types/quiz';
import { fill } from '../../i18n/format';
import { TeamRanking } from '../leaderboard/TeamRanking';

interface HostLeaderboardProps {
  lobby: LobbyText;
  players: Record<string, Player>;
  teams?: Team[];
  index: number;
  total: number;
  isVideo: boolean;
  removeButton: (player: Player) => React.ReactNode;
  onNext: () => void;
}

export const HostLeaderboard: React.FC<HostLeaderboardProps> = ({ lobby, players, teams, index: currentQuestionIndex, total: totalQuestions, isVideo, removeButton, onNext }) => {
  return (
    <div className="host-leaderboard w-full max-w-3xl flex flex-col gap-3">
      <div className="bg-white border border-line rounded-3xl p-6 md:p-8 shadow-lg backdrop-blur-md">
        <div className="host-leaderboard-heading flex flex-wrap items-center justify-between gap-3 mb-3 pb-3 border-b border-line">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-mandarino/20 border border-mandarino/40 text-accent-ink">
              <Trophy className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-2xl font-black text-ink">{lobby.playersRanking}</h2>
              <p className="text-xs text-muted">
                {fill(lobby.afterQuestion, { n: currentQuestionIndex + 1, total: totalQuestions })}
              </p>
            </div>
          </div>

          <button
            onClick={onNext}
            className="btn-primary px-6 py-2.5 rounded-xl font-bold text-sm flex items-center gap-2 shadow-lg transition cursor-pointer"
          >
            <span>
              {isVideo ? lobby.resumeVideo : currentQuestionIndex + 1 < totalQuestions ? lobby.nextQuestion : lobby.finalRanking}
            </span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {teams && <div className="mb-4"><TeamRanking teams={teams} players={Object.values(players)} /></div>}
        {/* Ranked list */}
        <div className="host-ranking flex flex-col gap-2.5">
          {Object.values(players)
            .sort((a, b) => b.score - a.score)
            .map((p, idx) => (
              <div
                key={p.id}
                className={`p-3.5 rounded-xl border flex items-center justify-between gap-4 transition ${
                  idx === 0
                    ? 'bg-mandarino/15 border-mandarino text-ink font-black'
                    : idx === 1
                    ? 'bg-surface-soft border-line text-ink font-bold'
                    : idx === 2
                    ? 'bg-mandarino/15 border-mandarino text-ink font-bold'
                    : 'bg-surface-soft border-line text-muted'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="w-7 text-center font-black text-sm text-accent-ink">
                    #{idx + 1}
                  </span>
                  <span className="text-2xl">{p.avatar}</span>
                  <span className="font-bold text-base">{p.name}</span>
                  {p.streak > 1 && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-mandarino/20 text-accent-ink border border-mandarino/30 font-bold">
                      🔥 {fill(lobby.streakRun, { n: p.streak })}
                    </span>
                  )}
                </div>

                <span className="flex items-center gap-2"><span className="font-mono font-black text-lg text-ink">
                  {p.score.toLocaleString()} pt
                </span>{removeButton(p)}</span>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
};
