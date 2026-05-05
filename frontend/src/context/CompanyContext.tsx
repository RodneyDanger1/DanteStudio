import React, { createContext, useContext, useState, useEffect } from 'react';

interface CompanyContextType {
  selectedCompanyId: string | null;
  setSelectedCompanyId: (id: string | null) => void;
  clearCompany: () => void;
}

const CompanyContext = createContext<CompanyContextType | undefined>(undefined);

export function CompanyProvider({ children }: { children: React.ReactNode }) {
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(() => {
    return localStorage.getItem('adk_selected_company_id');
  });

  useEffect(() => {
    if (selectedCompanyId) {
      localStorage.setItem('adk_selected_company_id', selectedCompanyId);
    } else {
      localStorage.removeItem('adk_selected_company_id');
    }
  }, [selectedCompanyId]);

  // Bug Fix F-02: Sync URL → Context
  // Ensures that deep-linking or browser back/forward buttons update the state.
  useEffect(() => {
    const handleUrlSync = () => {
      const params = new URLSearchParams(window.location.search);
      const companyId = params.get('company');
      if (companyId && companyId !== selectedCompanyId) {
        setSelectedCompanyId(companyId);
      }
    };

    handleUrlSync();
    window.addEventListener('popstate', handleUrlSync);
    return () => window.removeEventListener('popstate', handleUrlSync);
  }, [selectedCompanyId]);

  const clearCompany = () => setSelectedCompanyId(null);

  return (
    <CompanyContext.Provider value={{ selectedCompanyId, setSelectedCompanyId, clearCompany }}>
      {children}
    </CompanyContext.Provider>
  );
}

export function useCompany() {
  const context = useContext(CompanyContext);
  if (context === undefined) {
    throw new Error('useCompany must be used within a CompanyProvider');
  }
  return context;
}
