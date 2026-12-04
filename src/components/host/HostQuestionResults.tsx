import React from 'react';
import type { LobbyText } from '../../i18n/lobby';
import { ArrowRight, CheckCircle, XCircle } from 'lucide-react';
import type { GameSession, Question } from '../../types/quiz';
import { chosenIds, isScored } from '../../services/questionTypes';
import { fill } from '../../i18n/format';
import { OPTION_COLORS } from '../../utils/quizStyles';

interface HostQuestionResultsProps {
  lobby: LobbyText;
  question: Question;
  index: number;
  answers: GameSession['answersForCurrentQuestion'];
  playerCount: number;
  typeHint?: string;
  showExplanation?: boolean;
  onNext: () => void;
}

export const HostQuestionResults: React.FC<HostQuestionResultsProps> = ({ lobby, question: currentQuestion, index: currentQuestionIndex, answers: currentAnswers, playerCount, typeHint, showExplanation, onNext }) => {
  return (
    <div className="host-results w-full max-w-4xl flex flex-col gap-3">
      <div className="bg-white border border-line rounded-3xl p-6 md:p-8 shadow-lg backdrop-blur-md">
        <span className="text-xs uppercase font-extrabold text-accent-ink tracking-wider mb-2 block">
          {fill(lobby.resultsN, { n: currentQuestionIndex + 1 })}
        </span>
        <h2 className="text-xl md:text-2xl font-black text-ink mb-6">
          {currentQuestion.text}
        </h2>

        {typeHint && <p className="font-bold text-petrolio mb-3">{typeHint}</p>}
        {currentQuestion.type === 'ordering' && <div className="host-order mb-4">
          <p className="font-black text-ink">{lobby.correctOrder}</p>
          <ol className="list-decimal pl-6 font-bold text-ink text-lg">{currentQuestion.options.map(option => <li key={option.id}>{option.text}</li>)}</ol>
          <p className="text-sm text-muted mt-1">{fill(lobby.orderExact, { correct: Object.values(currentAnswers).filter(a => a.isCorrect).length, answered: Object.keys(currentAnswers).length })}</p>
        </div>}
        {/* Answers Bar Chart */}
        {currentQuestion.type !== 'ordering' && <div className="flex flex-col gap-3">
          {currentQuestion.options.map((option, idx) => {
            const votes = Object.values(currentAnswers).filter(
              (a) => chosenIds(a).includes(option.id)
            ).length;
            const pct = playerCount > 0 ? Math.round((votes / playerCount) * 100) : 0;
            const colorKey = option.color;
            const colorStyle = OPTION_COLORS[colorKey];

            return (
              <div
                key={option.id}
                className={`p-4 rounded-xl border-2 flex items-center justify-between gap-4 relative overflow-hidden transition ${
                  !isScored(currentQuestion) ? 'border-line bg-surface-soft'
                  : option.isCorrect
                    ? 'border-emerald-400 bg-emerald-50'
                    : 'border-line bg-surface-soft opacity-70'
                }`}
              >
                {/* Vote bar fill */}
                <div
                  className="absolute left-0 top-0 bottom-0 bg-petrolio/30 transition-all duration-700 pointer-events-none"
                  style={{ width: `${pct}%` }}
                ></div>

                <div className="flex items-center gap-3 z-10">
                  {!isScored(currentQuestion) ? null : option.isCorrect ? (
                    <CheckCircle className="w-6 h-6 text-emerald-700 shrink-0" />
                  ) : (
                    <XCircle className="w-6 h-6 text-muted shrink-0" />
                  )}
                  <span className="font-bold text-ink text-base md:text-lg">
                    {option.text}
                  </span>
                </div>

                <div className="flex items-center gap-2 z-10 font-bold">
                  <span className="text-ink text-sm md:text-base">{fill(lobby.votes, { n: votes })}</span>
                  <span className="text-xs text-muted">({pct}%)</span>
                </div>
              </div>
            );
          })}
        </div>}

        {showExplanation && currentQuestion.explanation && <p className="mt-4 text-petrolio">{currentQuestion.explanation}</p>}
        {/* Next Action Button */}
        <div className="host-actions mt-4 flex justify-end">
          <button
            onClick={onNext}
            className="btn-primary px-6 py-3 rounded-xl font-bold text-sm flex items-center gap-2 shadow-md transition cursor-pointer"
          >
            <span>{lobby.partialRanking}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
