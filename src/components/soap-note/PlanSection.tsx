import React from 'react';
import { Plan, Prescription, SectionDocumentationScore } from '../../types';
import { Pill, Plus, Trash2 } from 'lucide-react';
import { DocumentationConfidenceBadge } from './DocumentationConfidenceBadge';

interface PlanSectionProps {
  plan: Plan;
  confidence?: SectionDocumentationScore;
  isEditing: boolean;
  onChange: (updatedPlan: Plan) => void;
  onPrescriptionChange: (index: number, field: keyof Prescription, value: string) => void;
  onAddPrescription: () => void;
  onRemovePrescription: (index: number) => void;
}

export const PlanSection: React.FC<PlanSectionProps> = ({
  plan,
  confidence,
  isEditing,
  onChange,
  onPrescriptionChange,
  onAddPrescription,
  onRemovePrescription,
}) => {
  return (
    <div id="soap-section-plan" className="card-base space-y-5">
      <div className="flex items-center justify-between border-b border-slate-100 pb-3">
        <div className="flex items-center space-x-2">
          <span className="w-2 h-6 bg-teal-600 rounded-full shrink-0"></span>
          <h3 className="font-bold text-slate-800 uppercase tracking-wider text-xs flex items-center space-x-2">
            <span>Plan & Management (P)</span>
          </h3>
        </div>
        <div className="flex items-center space-x-2">
          <DocumentationConfidenceBadge sectionName="Plan (P)" confidence={confidence} />
          <span className="text-[10px] text-teal-800 bg-teal-50 px-2.5 py-0.5 rounded-lg border border-teal-200 font-bold">
            Draft Orders • Clinician Review Required
          </span>
        </div>
      </div>

      {/* Prescriptions Table / Cards */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <label className="text-slate-500 text-[10px] uppercase font-bold tracking-wider flex items-center space-x-1.5">
            <Pill className="w-3.5 h-3.5 text-teal-600" />
            <span>Prescriptions & Medication Orders:</span>
          </label>
          {isEditing && (
            <button
              type="button"
              onClick={onAddPrescription}
              className="btn-secondary text-xs py-1 px-2.5 text-teal-700 border-teal-200 bg-teal-50/70"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Medication</span>
            </button>
          )}
        </div>

        {plan.prescriptions?.length > 0 ? (
          <div className="overflow-x-auto bg-slate-50 rounded-2xl border border-slate-200/80">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-500 font-bold uppercase text-[10px] tracking-wider">
                  <th className="p-3">Medication</th>
                  <th className="p-3">Dosage</th>
                  <th className="p-3">Frequency</th>
                  <th className="p-3">Duration</th>
                  <th className="p-3">Clinical Instructions</th>
                  {isEditing && <th className="p-3 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 bg-white">
                {plan.prescriptions.map((rx, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                    <td className="p-3 font-bold text-slate-800">
                      {isEditing ? (
                        <input
                          type="text"
                          value={rx.medication}
                          onChange={(e) => onPrescriptionChange(idx, 'medication', e.target.value)}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg p-1.5 text-xs text-slate-800"
                        />
                      ) : (
                        rx.medication
                      )}
                    </td>
                    <td className="p-3 text-teal-700 font-semibold font-mono">
                      {isEditing ? (
                        <input
                          type="text"
                          value={rx.dosage}
                          onChange={(e) => onPrescriptionChange(idx, 'dosage', e.target.value)}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg p-1.5 text-xs text-slate-800"
                        />
                      ) : (
                        rx.dosage
                      )}
                    </td>
                    <td className="p-3 text-slate-700">
                      {isEditing ? (
                        <input
                          type="text"
                          value={rx.frequency}
                          onChange={(e) => onPrescriptionChange(idx, 'frequency', e.target.value)}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg p-1.5 text-xs text-slate-800"
                        />
                      ) : (
                        rx.frequency
                      )}
                    </td>
                    <td className="p-3 text-slate-700">
                      {isEditing ? (
                        <input
                          type="text"
                          value={rx.duration || ''}
                          onChange={(e) => onPrescriptionChange(idx, 'duration', e.target.value)}
                          placeholder="e.g. 5 days"
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg p-1.5 text-xs text-slate-800"
                        />
                      ) : (
                        rx.duration || '—'
                      )}
                    </td>
                    <td className="p-3 text-slate-600 text-[11px]">
                      {isEditing ? (
                        <input
                          type="text"
                          value={rx.instructions}
                          onChange={(e) => onPrescriptionChange(idx, 'instructions', e.target.value)}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg p-1.5 text-xs text-slate-800"
                        />
                      ) : (
                        rx.instructions
                      )}
                    </td>
                    {isEditing && (
                      <td className="p-3 text-right">
                        <button
                          type="button"
                          onClick={() => onRemovePrescription(idx)}
                          className="p-1.5 rounded-lg bg-red-50 text-red-600 hover:text-red-700 border border-red-200"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-slate-400 italic bg-slate-50 p-3 rounded-xl border border-slate-200">
            No prescriptions ordered during this visit.
          </p>
        )}
      </div>

      {/* Diagnostic Tests, Education & Follow-up */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <label className="block text-slate-500 text-[10px] uppercase font-bold tracking-wider mb-1">
            Diagnostic Tests Ordered:
          </label>
          {isEditing ? (
            <textarea
              rows={3}
              value={(plan.diagnostic_tests_ordered || []).join(', ')}
              onChange={(e) =>
                onChange({
                  ...plan,
                  diagnostic_tests_ordered: e.target.value
                    .split(',')
                    .map((item) => item.trim())
                    .filter(Boolean),
                })
              }
              placeholder="Comma-separated diagnostic orders"
              className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-slate-800 text-xs"
            />
          ) : (
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 min-h-[70px] flex flex-wrap gap-1.5 items-start">
              {plan.diagnostic_tests_ordered?.length > 0 ? (
                plan.diagnostic_tests_ordered.map((test, idx) => (
                  <span key={idx} className="badge-brand text-[11px]">
                    {test}
                  </span>
                ))
              ) : (
                <span className="text-slate-400 italic">None ordered</span>
              )}
            </div>
          )}
        </div>

        <div>
          <label className="block text-slate-500 text-[10px] uppercase font-bold tracking-wider mb-1">
            Patient Education & Lifestyle:
          </label>
          {isEditing ? (
            <textarea
              rows={3}
              value={plan.patient_education}
              onChange={(e) =>
                onChange({
                  ...plan,
                  patient_education: e.target.value,
                })
              }
              className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-slate-800 text-xs"
            />
          ) : (
            <p className="text-slate-700 bg-slate-50 p-3 rounded-xl border border-slate-200 leading-relaxed font-medium">
              {plan.patient_education || 'Standard health education provided.'}
            </p>
          )}
        </div>

        <div>
          <label className="block text-slate-500 text-[10px] uppercase font-bold tracking-wider mb-1">
            Follow-up & Safety Netting:
          </label>
          {isEditing ? (
            <textarea
              rows={3}
              value={plan.follow_up}
              onChange={(e) =>
                onChange({
                  ...plan,
                  follow_up: e.target.value,
                })
              }
              className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-slate-800 text-xs"
            />
          ) : (
            <p className="text-teal-900 bg-teal-50/60 p-3 rounded-xl border border-teal-200 leading-relaxed font-semibold">
              {plan.follow_up || 'Return as needed if symptoms worsen.'}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
