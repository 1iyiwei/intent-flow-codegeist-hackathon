import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button,
  Heading,
  Inline,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  Textfield,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { ApplyResult } from '../apply';
import type { EvidenceRow, FindingRow } from '../panel';
import type { PanelResponse } from '../panelService';
import type { SuggestedAction } from '../types';

// The Issue Panel. It only draws what the backend decides: every decision (consent, scoring,
// which actions exist, what they would change) is made in src/panelService.ts.

type Source = 'rules' | 'rovo_agent';

interface Block {
  source: Source;
  mode: 'confident' | 'low_confidence';
  intentLabel?: string;
  confidencePercent?: number;
  suggestedActions?: SuggestedAction[];
  evidenceRows: EvidenceRow[];
  findingRows: FindingRow[];
  graphContextMissing?: boolean;
  jiraSnapshotMissing?: boolean;
  childrenRead?: number;
  reasoning?: string;
}

const call = async <T,>(name: string, payload?: Record<string, unknown>): Promise<T> =>
  (await invoke(name, payload)) as unknown as T;

const SOURCE_TITLE: Record<Source, string> = { rules: 'Rule-based result', rovo_agent: 'Rovo agent assessment' };

const App = () => {
  const context = useProductContext();
  const issueKey = (context?.extension as { issue?: { key?: string } } | undefined)?.issue?.key;

  const [typedKey, setTypedKey] = useState('');
  const [epicKey, setEpicKey] = useState<string | null>(null);
  const [panel, setPanel] = useState<PanelResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ appearance: 'success' | 'error' | 'information'; text: string } | null>(null);
  const [confirming, setConfirming] = useState<{ source: Source; index: number } | null>(null);

  const run = useCallback(async <T,>(name: string, payload: Record<string, unknown>): Promise<T | null> => {
    setBusy(true);
    setNotice(null);
    try {
      return await call<T>(name, payload);
    } catch {
      setNotice({ appearance: 'error', text: 'Something went wrong. Please try again.' });
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  const load = useCallback(
    async (key: string, refresh = false) => {
      const result = await run<PanelResponse>('getPanel', { epicKey: key, refresh });
      if (result) setPanel(result);
    },
    [run],
  );

  // On an issue page, load as soon as we know which issue it is.
  useEffect(() => {
    if (issueKey) {
      setEpicKey(issueKey);
      void load(issueKey);
    }
  }, [issueKey, load]);

  const actOnPanel = async (name: string) => {
    const result = await run<PanelResponse>(name, { epicKey });
    if (result) setPanel(result);
  };

  const replay = async () => {
    const result = await run<{ replay: { kind: string }; panel: PanelResponse }>('replay', { epicKey });
    if (!result) return;
    setPanel(result.panel);
    setNotice(
      result.replay.kind === 'replayed'
        ? { appearance: 'success', text: 'Demo activity loaded. It is marked as demo data below.' }
        : { appearance: 'error', text: 'Opt in first to load demo activity.' },
    );
  };

  const apply = async () => {
    if (!confirming) return;
    const { source, index } = confirming;
    setConfirming(null);
    const result = await run<{ result: ApplyResult; panel: PanelResponse }>('apply', { epicKey, source, actionIndex: index });
    if (!result) return;
    setPanel(result.panel);
    const r = result.result;
    setNotice(
      r.kind === 'rejected'
        ? { appearance: 'error', text: `Not applied: ${r.reason}` }
        : { appearance: r.kind === 'applied' ? 'success' : 'information', text: `${r.kind === 'applied' ? 'Applied' : 'Already applied'}: ${r.issueKeys.join(', ')}` },
    );
  };

  // ---- pieces

  const keyForm = !issueKey && (
    <Stack space="space.100">
      <Text>Enter the key of an epic, for example PROJ-12.</Text>
      <Inline space="space.100" alignBlock="center">
        <Textfield name="epicKey" placeholder="PROJ-12" onChange={(e) => setTypedKey(e.target.value)} />
        <Button
          appearance="primary"
          isDisabled={busy || typedKey.trim().length === 0}
          onClick={() => {
            setEpicKey(typedKey.trim().toUpperCase());
            void load(typedKey);
          }}
        >
          Load
        </Button>
      </Inline>
    </Stack>
  );

  const renderBlock = (block: Block) => {
    const confirmations = panel?.confirmations[block.source] ?? [];
    const applied = panel?.applied[block.source] ?? [];
    return (
      <Stack space="space.150">
        <Heading size="small">{SOURCE_TITLE[block.source]}</Heading>
        {block.reasoning && <Text>{`Agent's reasoning: ${block.reasoning}`}</Text>}
        {block.mode === 'low_confidence' ? (
          <SectionMessage appearance="information" title="No confident intent was detected">
            <Text>There is not enough of a pattern yet to make a suggestion.</Text>
            {block.intentLabel && (
              <Text>{`Closest match: ${block.intentLabel} (${block.confidencePercent ?? 0}%). A suggestion needs at least 60%.`}</Text>
            )}
          </SectionMessage>
        ) : (
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Heading size="medium">{block.intentLabel ?? ''}</Heading>
              <Lozenge appearance="inprogress" isBold>{`${block.confidencePercent ?? 0}% confident`}</Lozenge>
            </Inline>
            <Text>You can apply these suggestions. Nothing changes in Jira until you confirm.</Text>
            {(block.suggestedActions ?? []).map((_, index) => (
              <Stack key={index} space="space.050">
                <Text>{confirmations[index] ?? ''}</Text>
                {applied[index] ? (
                  <Lozenge appearance="success">{`Applied: ${applied[index]!.join(', ')}`}</Lozenge>
                ) : (
                  <Inline>
                    <Button isDisabled={busy} onClick={() => setConfirming({ source: block.source, index })}>Apply</Button>
                  </Inline>
                )}
              </Stack>
            ))}
          </Stack>
        )}

        {block.graphContextMissing && (
          <SectionMessage appearance="warning" title="Related context was unavailable">
            <Text>Related Confluence and Jira context could not be read, so suggestions use only your activity.</Text>
          </SectionMessage>
        )}
        {block.jiraSnapshotMissing && (
          <SectionMessage appearance="warning" title="Current statuses were unavailable">
            <Text>The current status of the child issues could not be read, so stalled work cannot be detected.</Text>
          </SectionMessage>
        )}

        {typeof block.childrenRead === 'number' && (
          <Text>{`Based on your recent activity and ${block.childrenRead} child issue${block.childrenRead === 1 ? '' : 's'} of this epic.`}</Text>
        )}
        <Heading size="xsmall">Why I think this</Heading>
        <Stack space="space.050">
          {block.findingRows.map((row) => (
            <Text key={`${row.issueKey}-${row.text}`}>{`${row.issueKey}: ${row.text}`}</Text>
          ))}
          {block.evidenceRows.map((row, i) => (
            <Inline key={i} space="space.100" alignBlock="center">
              <Text>{`${row.explanation} (${row.actionType.replace('_', ' ')}, ${row.timestamp.slice(0, 16).replace('T', ' ')})`}</Text>
              {row.demoData && <Lozenge appearance="default">Demo data</Lozenge>}
            </Inline>
          ))}
          {block.findingRows.length === 0 && block.evidenceRows.length === 0 && <Text>No supporting events.</Text>}
        </Stack>
      </Stack>
    );
  };

  const body = () => {
    if (!panel) return busy ? <Spinner label="Working out your intent" /> : null;
    const view = panel.view;
    switch (view.mode) {
      case 'invalid_epic_key':
        return <SectionMessage appearance="error" title="Not an issue key"><Text>Enter a key like PROJ-12.</Text></SectionMessage>;
      case 'epic_not_found':
        return <SectionMessage appearance="error" title="Epic not found"><Text>That issue does not exist, or you cannot see it.</Text></SectionMessage>;
      case 'not_epic':
        return <SectionMessage appearance="information" title="Open an epic"><Text>Intent Flow works on epics. Open an epic to see what you seem to be working toward.</Text></SectionMessage>;
      case 'consent_prompt':
        return (
          <Stack space="space.150">
            <Text>{panel.consentPromptText ?? ''}</Text>
            <Inline><Button appearance="primary" isDisabled={busy} onClick={() => actOnPanel('optIn')}>Opt in</Button></Inline>
          </Stack>
        );
      case 'loading':
        return <Spinner label="Working out your intent" />;
      case 'insufficient':
        return (
          <Stack space="space.150">
            <Text>There is not enough recent activity on this epic to guess what you are doing. Work on the epic for a while, or load demo activity to see how this looks.</Text>
            <Inline><Button appearance="primary" isDisabled={busy} onClick={replay}>Load demo activity</Button></Inline>
          </Stack>
        );
      case 'error':
        return (
          <SectionMessage appearance="error" title="Could not work out an intent">
            <Text>{`The problem was: ${view.errorCategory ?? 'unknown'}.`}</Text>
            <Inline><Button onClick={() => epicKey && load(epicKey, true)}>Retry</Button></Inline>
          </SectionMessage>
        );
      default: {
        const { assessment, ...main } = view;
        return (
          <Stack space="space.300">
            {renderBlock({ ...main, source: 'rules', mode: main.mode, evidenceRows: main.evidenceRows ?? [], findingRows: main.findingRows ?? [] } as Block)}
            {assessment && renderBlock({ ...assessment, source: 'rovo_agent' })}
          </Stack>
        );
      }
    }
  };

  const controlsVisible = panel && ['confident', 'low_confidence', 'insufficient', 'error'].includes(panel.view.mode);
  const modalText = confirming ? panel?.confirmations[confirming.source][confirming.index] : undefined;

  return (
    <Stack space="space.200">
      {keyForm}
      {notice && <SectionMessage appearance={notice.appearance}><Text>{notice.text}</Text></SectionMessage>}
      {busy && panel && <Spinner label="Working" />}
      {body()}
      {controlsVisible && (
        <Inline space="space.100">
          <Button isDisabled={busy} onClick={() => epicKey && load(epicKey, true)}>Refresh</Button>
          <Button isDisabled={busy} onClick={replay}>Load demo activity</Button>
          <Button appearance="subtle" isDisabled={busy} onClick={() => actOnPanel('optOut')}>Opt out and delete my data</Button>
        </Inline>
      )}
      <ModalTransition>
        {confirming && (
          <Modal onClose={() => setConfirming(null)}>
            <ModalHeader><ModalTitle>Apply this change?</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.100">
                <Text>This will make exactly this change in Jira:</Text>
                <Text><Strong>{modalText ?? ''}</Strong></Text>
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirming(null)}>Cancel</Button>
              <Button appearance="primary" onClick={apply}>Apply</Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
