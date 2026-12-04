import { useEffect } from 'react';
import type { Choice } from '../../services/questionTypes';
import type { GameSession, Player, Question } from '../../types/quiz';
import { BOT_PLAYERS, gameSync, generateBotAnswer } from '../../services/gameSync';
import { sounds } from '../../services/soundEffects';

interface BotOptions {
  pin: string;
  isVideo: boolean;
  status: GameSession['status'];
  questionIndex: number;
  question: Question | undefined;
  players: Record<string, Player>;
  currentPlayers: () => Record<string, Player>;
  addPlayers: (players: Record<string, Player>) => void;
  answer: (playerId: string, choice: Choice, timeTakenMs: number) => void;
}

/** Sample participants for trying a game alone: they join on request and answer each question after a random delay. */
export function useBots({ pin, isVideo, status, questionIndex, question, players, currentPlayers, addPlayers, answer }: BotOptions) {
  const addBot = () => {
    const template = BOT_PLAYERS[Object.keys(players).length % BOT_PLAYERS.length];
    const id = `bot_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    sounds.playSelect();
    addPlayers({ ...currentPlayers(), [id]: { id, name: template.name, nickname: template.name, avatar: template.avatar, score: 0, streak: 0, isBot: true, connectedAt: Date.now() } });
  };
  useEffect(() => {
    if (status !== 'question' || !question) return;
    const timeouts = Object.values(players).filter(player => player.isBot).map(bot =>
      setTimeout(() => {
        const { timeTakenMs, ...choice } = generateBotAnswer(question, bot);
        if (isVideo) void gameSync.submitBotAnswer(pin, bot.id, question.id, choice);
        else answer(bot.id, choice, timeTakenMs);
      }, Math.floor(1500 + Math.random() * ((question.timeLimit - 2) * 1000))));
    return () => timeouts.forEach(clearTimeout);
  }, [status, questionIndex]);
  return { addBot };
}
