import { useState } from 'react';
import type { QuestionReport } from '../../services/gameReport';

const reportKey = (pin: string) => `qurioso_game_report_${pin}`;
function readReports(pin: string): Record<string, QuestionReport> {
  try { return JSON.parse(window.sessionStorage.getItem(reportKey(pin)) || '{}'); } catch { return {}; }
}

/** Per-question results for the final report, kept in this tab so a presenter reload does not lose them. */
export function useQuestionReports(pin: string, recovered: boolean) {
  const [reports, setReports] = useState<Record<string, QuestionReport>>(() => recovered ? readReports(pin) : {});
  const saveReports = (next: Record<string, QuestionReport>) => {
    setReports(next);
    try { window.sessionStorage.setItem(reportKey(pin), JSON.stringify(next)); } catch { /* The report stays in memory. */ }
  };
  const forgetReports = () => { try { window.sessionStorage.removeItem(reportKey(pin)); } catch { /* Nothing stored. */ } };
  return { reports, saveReports, forgetReports };
}
