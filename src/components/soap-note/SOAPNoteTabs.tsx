import React from 'react';
import { useTranslation } from '../../i18n';

export type SOAPTabType = 'all' | 'subjective' | 'objective' | 'assessment' | 'plan' | 'evidence';

interface SOAPNoteTabsProps {
  activeTab: SOAPTabType;
  onSelectTab: (tab: SOAPTabType) => void;
  evidenceCount?: number;
}

export const SOAPNoteTabs: React.FC<SOAPNoteTabsProps> = ({
  activeTab,
  onSelectTab,
  evidenceCount = 0,
}) => {
  const { t } = useTranslation();

  return (
    <div id="soap-tabs-bar" className="px-5 py-3 bg-slate-50 border-b border-slate-100 flex items-center space-x-2 text-xs overflow-x-auto">
      <button
        onClick={() => onSelectTab('all')}
        className={`px-3.5 py-1.5 rounded-xl font-bold cursor-pointer transition-all border ${
          activeTab === 'all'
            ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
            : 'bg-white text-slate-600 hover:bg-slate-100 border-slate-200'
        }`}
      >
        {t.soapView.tabAll}
      </button>
      <button
        onClick={() => onSelectTab('subjective')}
        className={`px-3.5 py-1.5 rounded-xl font-bold cursor-pointer transition-all border ${
          activeTab === 'subjective'
            ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
            : 'bg-white text-slate-600 hover:bg-slate-100 border-slate-200'
        }`}
      >
        {t.soapView.tabSubjective}
      </button>
      <button
        onClick={() => onSelectTab('objective')}
        className={`px-3.5 py-1.5 rounded-xl font-bold cursor-pointer transition-all border ${
          activeTab === 'objective'
            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
            : 'bg-white text-slate-600 hover:bg-slate-100 border-slate-200'
        }`}
      >
        {t.soapView.tabObjective}
      </button>
      <button
        onClick={() => onSelectTab('assessment')}
        className={`px-3.5 py-1.5 rounded-xl font-bold cursor-pointer transition-all border ${
          activeTab === 'assessment'
            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
            : 'bg-white text-slate-600 hover:bg-slate-100 border-slate-200'
        }`}
      >
        {t.soapView.tabAssessment}
      </button>
      <button
        onClick={() => onSelectTab('plan')}
        className={`px-3.5 py-1.5 rounded-xl font-bold cursor-pointer transition-all border ${
          activeTab === 'plan'
            ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
            : 'bg-white text-slate-600 hover:bg-slate-100 border-slate-200'
        }`}
      >
        {t.soapView.tabPlan}
      </button>
      <button
        onClick={() => onSelectTab('evidence')}
        className={`px-3.5 py-1.5 rounded-xl font-bold cursor-pointer transition-all border ${
          activeTab === 'evidence'
            ? 'bg-slate-800 text-white border-slate-800 shadow-xs'
            : 'bg-white text-slate-600 hover:bg-slate-100 border-slate-200'
        }`}
      >
        {t.soapView.tabEvidence} {evidenceCount > 0 ? `(${evidenceCount})` : ''}
      </button>
    </div>
  );
};
