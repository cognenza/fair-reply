import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, { Button, CodeBlock, DynamicTable, Heading, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { RegisterRow } from '../register/model';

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

  return (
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
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
