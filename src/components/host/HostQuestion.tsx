import React from 'react';
import type { LobbyText } from '../../i18n/lobby';
import type { Language } from '../../i18n/translations';
import type { Question } from '../../types/quiz';
import { SkipForward } from 'lucide-react';
import { displayOrder } from '../../services/questionTypes';
import { fill } from '../../i18n/format';
import { gameExperienceTranslations } from '../../i18n/gameExperience';
import { OPTION_COLORS, SHAPE_ICONS } from '../../utils/quizStyles';
import { ImageCredit } from '../common/ImageCredit';
import { FallbackImage } from '../common/FallbackImage';

interface HostQuestionProps {
  lobby: LobbyText;
  language: Language;
  question: Question;
  index: number;
  total: number;
  timeRemaining: number;
  answersCount: number;
  playerCount: number;
  typeHint?: string;
  onClose: () => void;
}

export const HostQuestion: React.FC<HostQuestionProps> = ({ lobby, language, question: currentQuestion, index: currentQuestionIndex, total: totalQuestions, timeRemaining, answersCount, playerCount, typeHint, onClose }) => {
  return (
    <div className="host-question w-full max-w-5xl flex flex-col gap-3">
      {/* Question Header & Clock */}
      <div className="host-question-heading bg-white border border-line rounded-2xl p-4 shadow-lg flex flex-col md:flex-row items-center justify-between gap-3">
        <div className="flex-1">
          <span className="text-xs uppercase font-extrabold text-accent-ink tracking-wider mb-2 block">
            {fill(lobby.questionOfTotal, { n: currentQuestionIndex + 1, total: totalQuestions })}
          </span>
          <h2 className="host-question-title text-2xl md:text-3xl font-black text-ink leading-snug">
            {currentQuestion.text}
          </h2>
        </div>

        {/* Giant Countdown Clock */}
        <div className="flex flex-col items-center">
          <div
            className={`host-timer w-24 h-24 rounded-2xl border-4 flex flex-col items-center justify-center transition-all shadow-md ${
              timeRemaining <= 5
                ? 'border-rose-500 bg-rose-50 text-rose-700 animate-pulse'
                : 'border-petrolio bg-surface-soft text-ink'
            }`}
          >
            <span className="font-mono font-black text-4xl">{timeRemaining}</span>
            <span className="text-[10px] uppercase font-bold text-muted">{lobby.seconds}</span>
          </div>
          <div className="mt-2 text-xs text-muted font-semibold">
            {lobby.answersSoFar}: <strong className="text-ink">{answersCount}</strong> / {playerCount}
          </div>
        </div>
      </div>

      {currentQuestion.mediaUrl && (
        <figure className="host-question-image space-y-1">
          <div className="w-full max-h-64 rounded-2xl overflow-hidden border border-line shadow-lg flex items-center justify-center bg-white">
            <FallbackImage src={currentQuestion.mediaUrl} alt={gameExperienceTranslations[language].questionImage} className="max-h-64 w-auto object-contain" placeholderClassName="h-48 w-full" />
          </div>
          <figcaption><ImageCredit attribution={currentQuestion.mediaAttribution} /></figcaption>
        </figure>
      )}

      {typeHint && <p className="host-type-hint font-bold text-petrolio">{typeHint}</p>}
      {/* 4 Interactive Answer Blocks */}
      <div className="host-options grid grid-cols-1 md:grid-cols-2 gap-3">
        {displayOrder(currentQuestion, currentQuestion.options).map((option, idx) => {
          const colorKey = option.color;
          const colorStyle = OPTION_COLORS[colorKey];
          const shapeKey = option.shape;
          const shapeSymbol = SHAPE_ICONS[shapeKey];

          return (
            <div
              key={option.id}
              className={`host-option p-3 rounded-2xl border-2 flex items-center gap-3 transition shadow-lg ${colorStyle.border} ${colorStyle.bg}`}
            >
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-xl font-black ${colorStyle.badge}`}>
                {shapeSymbol}
              </div>
              <span className="host-option-text font-bold text-lg md:text-xl text-ink min-w-0">
                <span className="font-black">{String.fromCharCode(65 + idx)} · </span>{option.text}
              </span>
            </div>
          );
        })}
      </div>

      {/* Host Skip Button */}
      <div className="host-actions flex justify-end pt-2">
        <button
          onClick={onClose}
          className="btn-primary flex items-center gap-2 px-5 py-3 rounded-xl text-sm cursor-pointer"
        >
          <SkipForward className="w-4 h-4" />
          <span>{lobby.closeTime}</span>
        </button>
      </div>
    </div>
  );
};
