import { useState } from 'react';
import { DashboardPage } from './pages/DashboardPage';
import { ProjectPage } from './pages/ProjectPage';
import { SettingsPage } from './pages/SettingsPage';
import { AnalysisDebugPage } from './pages/AnalysisDebugPage';

type View =
  | { name: 'dashboard' }
  | { name: 'project'; projectId: string }
  | { name: 'debug'; projectId: string; assetId: string }
  | { name: 'settings'; returnTo: { name: 'dashboard' } | { name: 'project'; projectId: string } };

export default function App() {
  const [view, setView] = useState<View>({ name: 'dashboard' });

  if (view.name === 'settings') {
    return <SettingsPage onBack={() => setView(view.returnTo)} />;
  }

  if (view.name === 'debug') {
    return (
      <AnalysisDebugPage
        projectId={view.projectId}
        initialAssetId={view.assetId}
        onBack={() => setView({ name: 'project', projectId: view.projectId })}
      />
    );
  }

  if (view.name === 'project') {
    return (
      <ProjectPage
        projectId={view.projectId}
        onBack={() => setView({ name: 'dashboard' })}
        onOpenSettings={() =>
          setView({ name: 'settings', returnTo: { name: 'project', projectId: view.projectId } })
        }
        onOpenDebug={(assetId) =>
          setView({ name: 'debug', projectId: view.projectId, assetId })
        }
      />
    );
  }

  return (
    <DashboardPage
      onOpenProject={(projectId) => setView({ name: 'project', projectId })}
      onOpenSettings={() => setView({ name: 'settings', returnTo: { name: 'dashboard' } })}
    />
  );
}
