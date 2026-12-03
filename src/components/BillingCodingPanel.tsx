import React, { useState } from 'react';
import { BillingSuggestions } from '../types';
import { Receipt, Copy, Check, Info, AlertTriangle, Trash2 } from 'lucide-react';
import { useTranslation } from '../i18n';

interface BillingCodingPanelProps {
  billingSuggestions: BillingSuggestions;
  onUpdateBilling?: (updated: BillingSuggestions) => void;
}

export const BillingCodingPanel: React.FC<BillingCodingPanelProps> = ({
  billingSuggestions,
  onUpdateBilling,
}) => {
  const { t } = useTranslation();
  const [copiedBilling, setCopiedBilling] = useState<boolean>(false);

  const icd10List = billingSuggestions?.icd_10_codes || [];
  const cptList = billingSuggestions?.cpt_codes || [];

  const handleCopyBilling = () => {
    const text = `CLINICAL BILLING & CODING SUGGESTIONS (UNVERIFIED DRAFT)
ICD-10 CODES:
${icd10List.map((c) => `- ${c.code}: ${c.description} (Confidence: ${c.confidence})`).join('\n')}

CPT EVALUATION & MANAGEMENT CODES:
${cptList.map((c) => `- ${c.code}: ${c.description}\n  Rationale: ${c.rationale}`).join('\n')}`;

    navigator.clipboard.writeText(text);
    setCopiedBilling(true);
    setTimeout(() => setCopiedBilling(false), 2000);
  };

  const handleRemoveIcd = (idx: number) => {
    if (!onUpdateBilling) return;
    onUpdateBilling({
      ...billingSuggestions,
      icd_10_codes: icd10List.filter((_, i) => i !== idx),
    });
  };

  const handleRemoveCpt = (idx: number) => {
    if (!onUpdateBilling) return;
    onUpdateBilling({
      ...billingSuggestions,
      cpt_codes: cptList.filter((_, i) => i !== idx),
    });
  };

  return (
    <div id="billing-coding-card" className="bg-white border border-slate-200/80 rounded-3xl p-5 overflow-hidden shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center space-x-2">
          <span className="w-2 h-6 bg-slate-800 rounded-full shrink-0"></span>
          <h3 className="font-bold text-slate-800 uppercase tracking-wider text-xs flex items-center space-x-2">
            <Receipt className="w-4 h-4 text-slate-700" />
            <span>{t.billingPanel.title}</span>
            <span className="text-[10px] bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-lg border border-slate-200 font-bold">
              ICD-10 & CPT Draft
            </span>
          </h3>
        </div>

        <button
          id="btn-copy-billing"
          type="button"
          onClick={handleCopyBilling}
          className="btn-secondary text-xs py-1.5 px-3"
        >
          {copiedBilling ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
          <span>{copiedBilling ? t.soapView.copied : t.soapView.copyEhr}</span>
        </button>
      </div>

      {/* Mandatory Verify-Before-Billing Guardrail */}
      <div
        id="billing-verify-warning"
        className="flex items-start space-x-2.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl p-3 text-xs font-medium"
      >
        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <span>{t.billingPanel.verifyWarning}</span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
        {/* ICD-10 Section */}
        <div className="space-y-3">
          <div className="flex items-center justify-between text-slate-500 font-bold uppercase text-[10px] tracking-wider">
            <span>{t.billingPanel.icd10Title}</span>
            <span className="text-slate-400 font-medium">({icd10List.length})</span>
          </div>

          {icd10List.length > 0 ? (
            <div className="space-y-2.5">
              {icd10List.map((item, idx) => {
                const confBadge =
                  item.confidence === 'High'
                    ? 'badge-success'
                    : item.confidence === 'Medium'
                    ? 'badge-warning'
                    : 'badge-brand text-slate-600 bg-slate-100 border-slate-200';

                return (
                  <div key={idx} className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 flex items-start justify-between gap-2 shadow-2xs">
                    <div className="space-y-1">
                      <span className="font-extrabold font-mono text-blue-700 text-sm bg-blue-50 px-2 py-0.5 rounded-md border border-blue-100">
                        {item.code}
                      </span>
                      <p className="text-slate-700 font-semibold leading-snug pt-0.5">{item.description}</p>
                    </div>
                    <div className="flex items-center space-x-1.5 shrink-0">
                      <span className={`${confBadge} text-[10px] py-0.5 px-2.5`}>
                        {item.confidence} {t.billingPanel.confidence}
                      </span>
                      {onUpdateBilling && (
                        <button
                          type="button"
                          onClick={() => handleRemoveIcd(idx)}
                          aria-label={`Remove ${item.code}`}
                          className="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-slate-400 italic bg-slate-50 p-3.5 rounded-2xl border border-slate-200">No ICD-10 codes suggested.</p>
          )}
        </div>

        {/* CPT Section */}
        <div className="space-y-3">
          <div className="flex items-center justify-between text-slate-500 font-bold uppercase text-[10px] tracking-wider">
            <span>{t.billingPanel.cptTitle}</span>
            <span className="text-slate-400 font-medium">({cptList.length})</span>
          </div>

          {cptList.length > 0 ? (
            <div className="space-y-2.5">
              {cptList.map((item, idx) => (
                <div key={idx} className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 space-y-1.5 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold font-mono text-indigo-700 text-sm bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                      {item.code}
                    </span>
                    <div className="flex items-center space-x-1.5">
                      <span className="text-[10px] text-slate-600 bg-slate-200/70 font-bold px-2 py-0.5 rounded-md">
                        E&M Draft
                      </span>
                      {onUpdateBilling && (
                        <button
                          type="button"
                          onClick={() => handleRemoveCpt(idx)}
                          aria-label={`Remove ${item.code}`}
                          className="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-slate-800 font-bold">{item.description}</p>
                  {item.rationale && (
                    <p className="text-slate-600 text-[11px] font-medium italic bg-white p-2.5 rounded-xl border border-slate-200/60 leading-relaxed">
                      <Info className="w-3.5 h-3.5 text-slate-400 inline mr-1.5 -mt-0.5" />
                      {item.rationale}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-slate-400 italic bg-slate-50 p-3.5 rounded-2xl border border-slate-200">No CPT codes suggested.</p>
          )}
        </div>
      </div>
    </div>
  );
};
