import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { SAMPLE_SCENARIOS } from '../data/sampleScenarios';
import { TranscriptInput } from '../components/TranscriptInput';
import { Header } from '../components/Header';
import { LanguageProvider } from '../i18n';

describe('Multi-Language Clinical Pipeline & UI Localization', () => {
  it('includes Spanish sample consultation scenario in sampleScenarios list', () => {
    const spanishScenario = SAMPLE_SCENARIOS.find((sc) => sc.id === 'spanish-consultation-fever');
    expect(spanishScenario).toBeDefined();
    expect(spanishScenario?.title).toContain('Spanish Consultation');
    expect(spanishScenario?.transcript).toContain('Buenos días Carlos');
  });

  it('renders Spanish transcript in TranscriptInput without any legacy offline-only warning banner', () => {
    const spanishTranscript = 'Doctor: Buenos días. Paciente: Tengo dolor de cabeza y fiebre.';

    render(
      <LanguageProvider>
        <TranscriptInput
          transcript={spanishTranscript}
          onChangeTranscript={() => {}}
          onSelectScenario={() => {}}
          onGenerateSOAP={() => {}}
          isGenerating={false}
        />
      </LanguageProvider>
    );

    expect(screen.getByDisplayValue(spanishTranscript)).toBeInTheDocument();
    expect(screen.queryByText(/Offline Mode/i)).not.toBeInTheDocument();
  });

  it('switches UI chrome between English and Spanish via Header language switcher', () => {
    render(
      <LanguageProvider>
        <Header
          onOpenHistory={() => {}}
          onOpenAnalytics={() => {}}
          onSelectSampleScenario={() => {}}
          totalEncountersCount={0}
          safetyAlertsCount={0}
        />
      </LanguageProvider>
    );

    expect(screen.getByText('Online Clinical API')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'ES' }));
    expect(screen.getByText('API Clínica en Línea')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'EN' }));
    expect(screen.getByText('Online Clinical API')).toBeInTheDocument();
  });
});
