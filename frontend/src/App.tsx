import { ReactFlowProvider } from '@xyflow/react';

import { useAutoCompile } from './compiler/useAutoCompile';
import { Canvas } from './components/Canvas';
import { Palette } from './components/Palette';
import { TabContext } from './components/TabContext';
import type { ProgramScope } from './schema/types';
import { useEditorStore } from './store';
import './App.css';

const TABS: { id: ProgramScope; label: string; hint: string }[] = [
  { id: 'global', label: 'Global', hint: 'runs once per tick' },
  { id: 'voice', label: 'Voice', hint: 'runs for each of the 8 voices' },
];

export default function App() {
  const activeTab = useEditorStore((s) => s.activeTab);
  const setActiveTab = useEditorStore((s) => s.setActiveTab);
  const autoLayout = useEditorStore((s) => s.autoLayout);
  const resetPatch = useEditorStore((s) => s.resetPatch);
  useAutoCompile();

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">Polysynth · Patch Editor</div>
        <nav className="tabs" role="tablist">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={tab.id === activeTab}
              className={`tab ${tab.id === activeTab ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              title={tab.hint}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        <div className="actions">
          <button onClick={() => autoLayout(activeTab)}>Auto layout</button>
          <button
            onClick={() => {
              if (window.confirm('Replace both programs with the default patch?')) resetPatch();
            }}
          >
            Reset to default
          </button>
        </div>
      </header>

      {/* one provider per tab, so each program keeps its own React Flow instance */}
      <TabContext.Provider value={activeTab}>
        <ReactFlowProvider key={activeTab}>
          <main className="workspace">
            <Palette />
            <Canvas />
          </main>
        </ReactFlowProvider>
      </TabContext.Provider>
    </div>
  );
}
