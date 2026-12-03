import React, { useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { SOAPNote, PatientInfo } from '../types';
import { Printer, X } from 'lucide-react';

interface PrintPrescriptionModalProps {
  patientInfo: PatientInfo;
  soapNote: SOAPNote;
  onClose: () => void;
}

export const PrintPrescriptionModal: React.FC<PrintPrescriptionModalProps> = ({
  patientInfo,
  soapNote,
  onClose,
}) => {
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key === 'Tab' && modalRef.current) {
        const focusables = modalRef.current.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    const timer = setTimeout(() => {
      const printBtn = modalRef.current?.querySelector<HTMLButtonElement>('button');
      if (printBtn) printBtn.focus();
    }, 50);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      clearTimeout(timer);
    };
  }, [onClose]);

  const handlePrint = () => {
    window.print();
  };

  const currentDate = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return (
    <motion.div
      id="print-prescription-overlay"
      className="modal-overlay"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <motion.div
        ref={modalRef}
        id="print-prescription-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="print-prescription-title"
        tabIndex={-1}
        className="modal-container focus:outline-none focus:ring-2 focus:ring-teal-400/50"
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={{ duration: 0.15 }}
      >
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center space-x-2">
            <Printer className="w-5 h-5 text-blue-600" />
            <h3 id="print-prescription-title" className="font-bold text-base text-slate-800">
              Print Patient Prescription & Advice Slip
            </h3>
          </div>
          <div className="flex items-center space-x-2">
            <button
              onClick={handlePrint}
              className="btn-primary py-1.5 px-3 text-xs"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Now</span>
            </button>
            <button
              onClick={onClose}
              aria-label="Close modal"
              className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-500 hover:text-slate-800 cursor-pointer transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Document Sheet Container */}
        <div className="p-6 overflow-y-auto bg-white text-slate-800 space-y-6 print-container text-xs sm:text-sm">
          {/* Printable Sheet Header */}
          <div className="border-b-2 border-blue-600 pb-4 text-center sm:text-left flex flex-col sm:flex-row justify-between items-start gap-4">
            <div>
              <h2 className="text-lg font-bold text-blue-700 tracking-tight">COMMUNITY HEALTH OUTREACH CLINIC</h2>
              <p className="text-slate-600 text-xs">Primary Care & Maternal-Child Health Department</p>
              <p className="text-slate-500 text-[11px]">{patientInfo.clinicLocation || 'Central Primary Care Facility'}</p>
            </div>
            <div className="text-right text-xs text-slate-600">
              <p className="font-semibold text-slate-800">Date: {currentDate}</p>
              <p>Status: {soapNote.workflow_status === 'approved' ? 'Approved Order' : 'AI Draft — Pending Signature'}</p>
            </div>
          </div>

          {/* Patient Details */}
          <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <span className="text-slate-500 block font-semibold">Patient Name:</span>
              <span className="font-bold text-slate-900">{patientInfo.name || 'Unspecified'}</span>
            </div>
            <div>
              <span className="text-slate-500 block font-semibold">Age / Sex:</span>
              <span className="text-slate-800">{patientInfo.age} yrs ({patientInfo.sex})</span>
            </div>
            <div>
              <span className="text-slate-500 block font-semibold">Known Allergies:</span>
              <span className="text-rose-700 font-semibold">{patientInfo.knownAllergies || 'NKDA'}</span>
            </div>
            <div>
              <span className="text-slate-500 block font-semibold">Diagnosis:</span>
              <span className="text-indigo-800 font-bold">{soapNote.assessment.primary_diagnosis || 'Primary Care Consultation'}</span>
            </div>
          </div>

          {/* Prescriptions Section */}
          <div className="space-y-2">
            <h4 className="font-bold text-sm text-teal-700 uppercase tracking-wider flex items-center space-x-2 border-b border-slate-200 pb-1">
              <span className="text-lg font-serif">Rx</span>
              <span>Prescribed Medications</span>
            </h4>

            {soapNote.plan.prescriptions?.length > 0 ? (
              <div className="space-y-2">
                {soapNote.plan.prescriptions.map((rx, idx) => (
                  <div key={idx} className="bg-slate-50 p-3 rounded-xl border border-slate-200 flex items-start justify-between">
                    <div>
                      <p className="font-bold text-slate-900 text-sm">
                        {idx + 1}. {rx.medication} <span className="text-teal-700 font-semibold">({rx.dosage})</span>
                      </p>
                      <p className="text-slate-700 mt-0.5">
                        Take {rx.frequency}{rx.duration ? ` • Duration: ${rx.duration}` : ''}
                      </p>
                      {rx.instructions && (
                        <p className="text-slate-500 italic text-xs mt-1">Note: {rx.instructions}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-slate-500 italic p-3 bg-slate-50 rounded-xl border border-slate-200">No oral or topical prescriptions ordered.</p>
            )}
          </div>

          {/* Patient Instructions */}
          <div className="space-y-2">
            <h4 className="font-bold text-xs text-slate-600 uppercase tracking-wider border-b border-slate-200 pb-1">
              Patient Care & Home Advice
            </h4>
            <p className="text-slate-700 bg-slate-50 p-3 rounded-xl border border-slate-200 leading-relaxed">
              {soapNote.plan.patient_education || 'Please take medications as instructed and stay well hydrated.'}
            </p>
          </div>

          {/* Follow-up & Doctor Signature Box */}
          <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row justify-between items-end gap-6 text-xs">
            <div>
              <span className="text-slate-500 font-semibold block">Follow-up Schedule:</span>
              <span className="text-teal-800 font-bold">{soapNote.plan.follow_up || 'Return as needed'}</span>
            </div>

            <div className="text-right space-y-1">
              <div className="w-48 h-10 border-b border-slate-400 border-dashed"></div>
              <p className="font-semibold text-slate-700">Attending Clinician Signature</p>
              <p className="text-slate-500 text-[10px]">
                {soapNote.workflow_status === 'approved'
                  ? 'MedScribe Lite • Clinician Signed & Approved'
                  : 'MedScribe Lite AI Draft • Clinician Verification Required'}
              </p>
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};

