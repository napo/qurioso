import React from 'react';
import type { LobbyText } from '../../i18n/lobby';


interface HostCountdownProps {
  lobby: LobbyText;
  count: number;
}

export const HostCountdown: React.FC<HostCountdownProps> = ({ lobby, count }) => {
  return (
    <div className="flex flex-col items-center justify-center py-20 animate-fade-in">
      <span className="text-sm font-black uppercase tracking-widest text-accent-ink mb-4">
        {lobby.getReady}
      </span>
      <div className="w-48 h-48 rounded-full bg-petrolio/30 border-4 border-mandarino flex items-center justify-center shadow-lg shadow-mandarino/30 animate-pulse">
        <span className="font-mono font-black text-8xl text-ink">
          {count}
        </span>
      </div>
    </div>
  );
};
