import React from 'react';
import {
  FileText, Edit3, Check, X, Copy, Volume2, VolumeX, Printer, Save, FileCode,
  ShieldCheck, Send, RotateCcw,
} from 'lucide-react';
import { DocumentationConfidence, EncounterWorkflowStatus, UserRole } from '../../types';
import { useTranslation } from '../../i18n';

interface SOAPNoteHeaderProps {
  isEditing: boolean;
  copiedEHR: boolean;
  isReadingAloud: boolean;
  documentationConfidence?: DocumentationConfidence;
  workflowStatus?: EncounterWorkflowStatus;
  version?: number;
  userRole?: UserRole;
  onEdit: () => void;
  onSaveEdits: () => void;
  onCancelEdits: () => void;
  onCopyEHR: () => void;
  onReadAloud: () => void;
  onOpenPrintPrescription: () => void;
  onOpenFHIR?: () => void;
  onSaveEncounter: () => void;
  onSubmitForReview?: () => void;
  onApproveNote?: () => void;
  onRejectNote?: () => void;
}

export const SOAPNoteHeader: React.FC<SOAPNoteHeaderProps> = ({
  isEditing,
  copiedEHR,
  isReadingAloud,
  documentationConfidence,
  workflowStatus = 'draft',
  version,
  userRole = 'doctor',
  onEdit,
  onSaveEdits,
  onCancelEdits,
  onCopyEHR,
  onReadAloud,
  onOpenPrintPrescription,
  onOpenFHIR,
  onSaveEncounter,
  onSubmitForReview,
  onApproveNote,
  onRejectNote,
}) => {
  const { t } = useTranslation();

  const statusMeta = (() => {
    switch (workflowStatus) {
      case 'approved':
        return { label: t.soapView.statusApproved, className: 'badge-success' };
      case 'in_review':
        return { label: t.soapView.statusInReview, className: 'badge-brand' };
      case 'rejected':
        return { label: t.soapView.statusRejected, className: 'badge-danger' };
      case 'intake':
        return { label: t.soapView.statusIntake, className: 'badge-warning' };
      default:
        return { label: t.soapView.statusDraft, className: 'badge-warning' };
    }
  })();

  const isDoctorOrAdmin = userRole === 'doctor' || userRole === 'admin';

  return (
    <div id="soap-note-header" className="px-5 py-4 bg-white border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <FileText className="w-5 h-5 text-blue-600" />
        <h2 className="font-bold text-slate-800 text-sm sm:text-base flex items-center space-x-2">
          <span>{t.soapView.headerTitle}</span>
          <span className={statusMeta.className}>
            {statusMeta.label}
          </span>
          {version !== undefined && (
            <span className="text-[11px] font-mono bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-lg">
              v{version}
            </span>
          )}
        </h2>
        {documentationConfidence && (
          <span
            id="soap-overall-confidence"
            className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 border border-blue-200"
          >
            {`${t.soapView.overallSupport}: ${
              documentationConfidence.overall_score <= 1
                ? Math.round(documentationConfidence.overall_score * 100)
                : Math.round(documentationConfidence.overall_score)
            }%`}
          </span>
        )}
      </div>

      {/* Action Buttons */}
      <div id="soap-actions" className="flex flex-wrap items-center gap-2">
        {isEditing ? (
          <>
            <button
              id="btn-save-edits"
              type="button"
              onClick={onSaveEdits}
              className="btn-primary py-1.5 px-3.5 text-xs bg-emerald-600 hover:bg-emerald-700"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{t.soapView.doneEditing}</span>
            </button>
            <button
              id="btn-cancel-edits"
              type="button"
              onClick={onCancelEdits}
              className="btn-secondary py-1.5 px-3 text-xs"
            >
              <X className="w-3.5 h-3.5" />
              <span>{t.soapView.cancel}</span>
            </button>
          </>
        ) : (
          <button
            id="btn-edit-soap"
            type="button"
            onClick={onEdit}
            className="btn-secondary py-1.5 px-3 text-xs"
          >
            <Edit3 className="w-3.5 h-3.5 text-blue-600" />
            <span>{t.soapView.editNote}</span>
          </button>
        )}

        <button
          id="btn-copy-ehr"
          type="button"
          onClick={onCopyEHR}
          className="btn-secondary py-1.5 px-3 text-xs"
        >
          {copiedEHR ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
          <span>{copiedEHR ? t.soapView.copied : t.soapView.copyEhr}</span>
        </button>

        <button
          id="btn-read-aloud"
          type="button"
          onClick={onReadAloud}
          className={`btn-secondary py-1.5 px-3 text-xs ${isReadingAloud ? 'text-amber-700 border-amber-300 bg-amber-50' : ''}`}
        >
          {isReadingAloud ? <VolumeX className="w-3.5 h-3.5 text-amber-600" /> : <Volume2 className="w-3.5 h-3.5 text-blue-600" />}
          <span className="hidden md:inline">{isReadingAloud ? t.soapView.stopSpeech : t.soapView.readAloud}</span>
        </button>

        <button
          id="btn-print-prescription"
          type="button"
          onClick={onOpenPrintPrescription}
          className="btn-secondary py-1.5 px-3 text-xs"
        >
          <Printer className="w-3.5 h-3.5 text-slate-600" />
          <span className="hidden md:inline">{t.soapView.printRx}</span>
        </button>

        {onOpenFHIR && (
          <button
            id="btn-export-fhir"
            type="button"
            onClick={onOpenFHIR}
            className="btn-secondary py-1.5 px-3 text-xs text-blue-700 border-blue-200 bg-blue-50/70 hover:bg-blue-100"
          >
            <FileCode className="w-3.5 h-3.5 text-blue-600" />
            <span className="hidden md:inline">{t.soapView.exportFhir}</span>
          </button>
        )}

        <button
          id="btn-save-encounter"
          type="button"
          onClick={onSaveEncounter}
          className="btn-primary py-1.5 px-3.5 text-xs shadow-xs"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{t.soapView.saveRecord}</span>
        </button>

        {onSubmitForReview && workflowStatus === 'draft' && (
          <button
            id="btn-submit-review"
            type="button"
            onClick={onSubmitForReview}
            className="btn-secondary py-1.5 px-3 text-xs border-blue-200 text-blue-700"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{t.soapView.submitReview}</span>
          </button>
        )}

        {isDoctorOrAdmin && onApproveNote && workflowStatus !== 'approved' && (
          <button
            id="btn-approve-soap"
            type="button"
            onClick={onApproveNote}
            className="btn-primary py-1.5 px-3 text-xs bg-emerald-600 hover:bg-emerald-700"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{t.soapView.approveNote}</span>
          </button>
        )}

        {isDoctorOrAdmin && onRejectNote && workflowStatus !== 'rejected' && (
          <button
            id="btn-reject-soap"
            type="button"
            onClick={onRejectNote}
            className="btn-secondary py-1.5 px-3 text-xs text-red-700 border-red-200 hover:bg-red-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">{t.soapView.rejectNote}</span>
          </button>
        )}
      </div>
    </div>
  );
};
