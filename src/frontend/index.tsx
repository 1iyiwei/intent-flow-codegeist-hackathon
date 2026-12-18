import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Text } from '@forge/react';
import { invoke } from '@forge/bridge';

// Placeholder panel from the template. It is replaced by the real Issue Panel in task 8.2.
const App = () => {
  const [data, setData] = useState<string | null>(null);

  useEffect(() => {
    invoke('getText').then((response) => setData(String(response)));
  }, []);

  return <Text>{data ?? 'Loading...'}</Text>;
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
