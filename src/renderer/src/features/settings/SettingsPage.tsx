import { useState } from 'react'
import { PageHeader } from '@/components/PageHeader'
import { Tabs, tabPanelProps, type TabItem } from '@/components/Tabs'
import { useDocumentTitle } from '@/lib/hooks'
import { AboutSection } from './AboutSection'
import { GeneralSection } from './GeneralSection'
import { ProvidersSection } from './ProvidersSection'
import './settings.css'

type Section = 'providers' | 'general' | 'about'

const SECTIONS: readonly TabItem<Section>[] = [
  { id: 'providers', label: 'Providers', icon: 'sparkles' },
  { id: 'general', label: 'General', icon: 'sliders' },
  { id: 'about', label: 'About', icon: 'info' }
]

export function SettingsPage() {
  useDocumentTitle('Settings · AI Factory')
  const [section, setSection] = useState<Section>('providers')
  return (
    <div className="page">
      <PageHeader title="Settings" subtitle="AI backends, appearance and storage.">
        <div className="settings__tabs">
          <Tabs<Section> label="Settings sections" idPrefix="settings" tabs={SECTIONS} value={section} onChange={setSection} />
        </div>
      </PageHeader>
      <div className="page__inner" {...tabPanelProps('settings', section)}>
        {section === 'providers' ? <ProvidersSection /> : null}
        {section === 'general' ? <GeneralSection /> : null}
        {section === 'about' ? <AboutSection /> : null}
      </div>
    </div>
  )
}
