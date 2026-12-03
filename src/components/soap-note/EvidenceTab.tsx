import React from 'react';
import { EvidenceSpan } from '../../types';
import { CheckCircle2, AlertTriangle, HelpCircle, Quote } from 'lucide-react';

interface EvidenceTabProps {
  evidenceSpans?: EvidenceSpan[];
}

export const EvidenceTab: React.FC<EvidenceTabProps> = ({ evidenceSpans = [] }) => {
  const supported = evidenceSpans.filter((e) => e.label === 'SUPPORTED').length;
  const contradicted = evidenceSpans.filter((e) => e.label === 'CONTRADICTED').length;
  const notEstablished = evidenceSpans.filter((e) => e.label === 'NOT_ESTABLISHED').length;

  const getBadgeStyle = (label: EvidenceSpan['label']) => {
    switch (label) {
      case 'SUPPORTED':
        return {
          badge: 'badge-success',
          icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />,
          card: 'bg-emerald-50/40 border-emerald-200',
        };
      case 'CONTRADICTED':
        return {
          badge: 'badge-danger',
          icon: <AlertTriangle className="w-3.5 h-3.5 text-red-700" />,
          card: 'bg-red-50/50 border-red-200',
        };
      default:
        return {
          badge: 'badge-warning',
          icon: <HelpCircle className="w-3.5 h-3.5 text-amber-700" />,
          card: 'bg-amber-50/40 border-amber-200',
        };
    }
  };

  return (
    <div id="soap-section-evidence" className="card-base space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center space-x-2">
          <span className="w-2 h-6 bg-blue-600 rounded-full shrink-0"></span>
          <h3 className="font-bold text-slate-800 uppercase tracking-wider text-xs">
            Claim Faithfulness & Transcript Evidence
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
          <span className="badge-success">{supported} SUPPORTED</span>
          <span className="badge-warning">{notEstablished} NOT_ESTABLISHED</span>
          <span className="badge-danger">{contradicted} CONTRADICTED</span>
        </div>
      </div>

      {evidenceSpans.length === 0 ? (
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs text-slate-600">
          No per-claim verification spans returned yet. Review each SOAP section directly against the consultation transcript before clinician approval.
        </div>
      ) : (
        <div className="space-y-3">
          {evidenceSpans.map((span, idx) => {
            const style = getBadgeStyle(span.label);
            return (
              <div key={idx} className={`p-3.5 rounded-2xl border ${style.card} space-y-2 text-xs`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    {span.section && (
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        {span.section}
                      </span>
                    )}
                    <p className="font-bold text-slate-800">{span.claim}</p>
                  </div>
                  <span className={style.badge}>
                    {style.icon}
                    <span>{span.label}</span>
                  </span>
                </div>

                {span.transcriptQuote && (
                  <div className="flex items-start space-x-2 bg-white border border-slate-200/80 rounded-xl p-2.5 text-slate-700 font-mono text-[11px]">
                    <Quote className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                    <span>"{span.transcriptQuote}"</span>
                  </div>
                )}

                {span.reason && (
                  <p className="text-[11px] text-slate-600 font-medium">{span.reason}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
