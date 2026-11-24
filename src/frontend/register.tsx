import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, { Button, CodeBlock, DynamicTable, Heading, Link, Stack, Tab, TabList, TabPanel, Tabs, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { RegisterRow } from '../register/model';
import { SERVICE_PROJECT_LINE } from '../workflow/projectScope';

interface RegisterPayload {
  error: string | null;
  rows: RegisterRow[];
  notice: string | null;
  csv: string;
}

const FILTERS: Array<{ id: 'all' | RegisterRow['state']; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'not-complaint', label: 'Not a complaint' },
  { id: 'complaint', label: 'Complaint' },
  { id: 'uncovered', label: 'Uncovered' },
  { id: 'ready', label: 'Ready' },
];

const Setup = () => {
  const [armed, setArmed] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Set before the first await, so a second click cannot start a second create while one is running. */
  const inFlight = useRef(false);
  /** Sample keys this page created or was told about. Sent back so a repeat click finds them before search does. */
  const knownKeys = useRef<string[]>([]);

  const create = async () => {
    if (inFlight.current) return;
    if (!armed) {
      setArmed(true);
      setMessage('This creates the 3 requests from the demo guide in this project. Click again to confirm. Nothing is created until you do.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    try {
      const result = (await invoke('createSamples', { knownKeys: knownKeys.current })) as {
        message?: string;
        error?: string | null;
        created?: string[];
        existing?: string[];
      };
      knownKeys.current = [...new Set([...knownKeys.current, ...(result.existing ?? []), ...(result.created ?? [])])];
      setMessage(result.message || result.error || 'Done.');
      setArmed(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not create the samples. Nothing further was created.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <Stack space="space.200">
      <Heading size="medium">Setup & demo</Heading>
      <Text>App installed. This page is open, so Fair Reply is installed on this site.</Text>
      <Text>
        Validator: Block resolve while complaint points are unanswered. On a company-managed project, open Advanced workflow configuration, add that validator to Resolve and Close, and publish. On a team-managed project, add it in the project workflow editor. The module is Preview.
      </Text>
      <Link href="https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-validator/">
        Workflow validator reference
      </Link>
      <Text>The demo guide defines 3 requests. The later steps are comments on the billing request, not extra tickets.</Text>
      <Button appearance="primary" isDisabled={busy} onClick={() => void create()}>
        Create sample requests
      </Button>
      {message ? <Text>{message}</Text> : null}
    </Stack>
  );
};

const App = () => {
  const [state, setState] = useState<(typeof FILTERS)[number]['id']>('all');
  const [model, setModel] = useState<RegisterPayload | null>(null);
  const [showCsv, setShowCsv] = useState(false);

  const load = useCallback(async (next: (typeof FILTERS)[number]['id']) => {
    const result = (await invoke('getRegister', { state: next })) as RegisterPayload;
    setModel(result);
  }, []);

  useEffect(() => {
    void load(state).catch(() => {
      setModel({ error: 'Could not read the register.', rows: [], notice: null, csv: '' });
    });
  }, [load, state]);

  if (model?.error === SERVICE_PROJECT_LINE) {
    return (
      <Stack space="space.150">
        <Heading size="medium">Fair Reply</Heading>
        <Text>{SERVICE_PROJECT_LINE}</Text>
      </Stack>
    );
  }

  return (
    <Tabs id="fair-reply-page">
      <TabList>
        <Tab>Complaints register</Tab>
        <Tab>Setup & demo</Tab>
      </TabList>
      <TabPanel>
    <Stack space="space.200">
      <Heading size="medium">Complaints register</Heading>
      <Text>Sorted by deadline. Times are Europe/Madrid. This page reads the indexed case and does not change it.</Text>
      <Stack space="space.100">
        {FILTERS.map((filter) => (
          <Button key={filter.id} appearance={filter.id === state ? 'primary' : 'subtle'} onClick={() => setState(filter.id)}>
            {filter.label}
          </Button>
        ))}
      </Stack>
      {!model ? <Text>Reading the register…</Text> : null}
      {model?.error ? <Text>{model.error}</Text> : null}
      {model && !model.error && model.rows.length === 0 ? <Text>No indexed work items in this project for that state.</Text> : null}
      {model && model.rows.length > 0 ? (
        <DynamicTable
          head={{
            cells: [
              { key: 'key', content: 'Key' },
              { key: 'summary', content: 'Summary' },
              { key: 'state', content: 'State' },
              { key: 'clock', content: 'Clock class' },
              { key: 'deadline', content: 'Deadline Europe/Madrid' },
              { key: 'left', content: 'Time left' },
              { key: 'overdue', content: 'Overdue' },
            ],
          }}
          rows={model.rows.map((row) => ({
            key: row.key,
            cells: [
              { key: 'key', content: row.key },
              { key: 'summary', content: row.summary },
              { key: 'state', content: row.state },
              { key: 'clock', content: row.clockClass },
              { key: 'deadline', content: row.deadlineMadrid },
              { key: 'left', content: row.timeLeft },
              { key: 'overdue', content: row.overdue },
            ],
          }))}
        />
      ) : null}
      {model?.notice ? <Text>{model.notice}</Text> : null}
      <Button appearance="default" onClick={() => setShowCsv(true)}>
        Export CSV
      </Button>
      {showCsv && model?.csv ? <CodeBlock language="text" text={model.csv} /> : null}
    </Stack>
      </TabPanel>
      <TabPanel>
        <Setup />
      </TabPanel>
    </Tabs>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
