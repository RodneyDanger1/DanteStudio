/**
 * VoiceContext — Global state for Dante Live voice interaction.
 * Enables "move around the app while talking" (Pillar 8).
 */
import React, { createContext, useContext, ReactNode } from 'react';
import { useDanteLive, UseDanteLiveReturn } from '../hooks/useDanteLive';
import { useCompany } from './CompanyContext';

const VoiceContext = createContext<UseDanteLiveReturn | undefined>(undefined);

export function VoiceProvider({ children }: { children: ReactNode }) {
  const { selectedCompanyId } = useCompany();
  // We don't pass sessionId here yet, as it might change per page.
  // But for "move around the app", the session should ideally be stable.
  const danteLive = useDanteLive();

  return (
    <VoiceContext.Provider value={danteLive}>
      {children}
    </VoiceContext.Provider>
  );
}

export function useVoice() {
  const context = useContext(VoiceContext);
  if (context === undefined) {
    throw new Error('useVoice must be used within a VoiceProvider');
  }
  return context;
}
