import {
  BUILDER_PAYMENT_THRESHOLD_DENOMINATOR,
  BUILDER_PAYMENT_THRESHOLD_NUMERATOR,
  EXCLUDED_FUTURE_EIPS,
  INCLUDED_EIPS,
  LIGHTHOUSE_COMMIT,
  LIGHTHOUSE_REPO,
  PROPOSER_REORG_CUTOFF_MS,
  REORG_HEAD_WEIGHT_THRESHOLD,
  REORG_MAX_EPOCHS_SINCE_FINALIZATION,
  REORG_PARENT_WEIGHT_THRESHOLD,
  SYNC_COMMITTEE_SIZE,
} from '../chains/ethereum-glamsterdam/constants.ts';
import type { GlamsterdamSnapshot } from '../chains/ethereum-glamsterdam/engine.ts';
import { PAYLOAD_STATUS_CODE, type ReorgConditionKey } from '../chains/ethereum-glamsterdam/forkChoice.ts';
import { ETHEREUM_GLAMSTERDAM_SPEC } from '../core/registry.ts';
import type {
  ClientReference,
  InspectableAttesters,
  InspectableBlock,
  InspectableBuilder,
  InspectableEntity,
  InspectableEpoch,
  InspectableForkNode,
  InspectableProposer,
  InspectablePtc,
  ScenarioId,
} from '../core/types.ts';

export type DrawerTone = 'neutral' | 'positive' | 'warning' | 'danger' | 'accent';

export interface DrawerCallbacks {
  readonly onClose?: () => void;
}

interface TelemetryCell {
  readonly label: string;
  readonly value: string;
  readonly tone?: DrawerTone;
  readonly wide?: boolean;
}

interface BayerMeter {
  readonly label: string;
  readonly valueText: string;
  readonly pct: number;
  readonly thresholdPct?: number;
  readonly tone: 'positive' | 'warning' | 'danger' | 'accent' | 'ochre';
}

const SVG_NS = 'http://www.w3.org/2000/svg';

const REORG_CONDITION_LABELS: Readonly<Record<ReorgConditionKey, string>> = {
  isPreviousSlotHead: 'head.slot + 1 == current_slot',
  withinReorgCutoff: `proposal_ms < ${PROPOSER_REORG_CUTOFF_MS}ms`,
  headWasLate: 'head_arrived_ms >= 3000ms',
  headIsWeak: `head_weight < ${REORG_HEAD_WEIGHT_THRESHOLD}%`,
  parentIsStrong: `parent_pending_weight > ${REORG_PARENT_WEIGHT_THRESHOLD}%`,
  finalityRecent: `epochs_since_finalized <= ${REORG_MAX_EPOCHS_SINCE_FINALIZATION}`,
  checkpointsMatch: 'justified & finalized match',
};

const REORG_CONDITION_ORDER: readonly ReorgConditionKey[] = [
  'isPreviousSlotHead',
  'withinReorgCutoff',
  'headWasLate',
  'headIsWeak',
  'parentIsStrong',
  'finalityRecent',
  'checkpointsMatch',
];

export function computeFnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function formatLighthouseRefUrl(ref: ClientReference): string {
  const base = `https://github.com/${ref.repo}/blob/${ref.commit}/${ref.file}`;
  return ref.line === undefined ? base : `${base}#L${ref.line}`;
}

function shortenPath(filePath: string): string {
  const segments = filePath.split('/');
  if (segments.length <= 2) {
    return filePath;
  }
  const tail = segments.slice(-2).join('/');
  return tail;
}

function buildBarcodeSvg(seed: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 220 26');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('ticket-barcode-svg');

  let state = computeFnv1a32(seed);
  let cursor = 0;

  while (cursor < 218) {
    state = (Math.imul(state ^ (state >>> 13), 0x01000193) + 0x9e3779b9) >>> 0;
    const barWidth = 1 + (state % 3);
    const gapWidth = 1 + ((state >>> 4) % 3);

    if (cursor + barWidth <= 220) {
      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('x', String(cursor));
      rect.setAttribute('y', '0');
      rect.setAttribute('width', String(barWidth));
      rect.setAttribute('height', '26');
      svg.appendChild(rect);
    }

    cursor += barWidth + gapWidth;
  }

  return svg;
}

function createSection(title: string, meta?: string): HTMLElement {
  const section = document.createElement('section');
  section.className = 'ticket-section';

  const head = document.createElement('div');
  head.className = 'ticket-section-head';

  const titleSpan = document.createElement('span');
  titleSpan.textContent = title;
  head.appendChild(titleSpan);

  if (meta !== undefined) {
    const metaSpan = document.createElement('span');
    metaSpan.textContent = meta;
    head.appendChild(metaSpan);
  }

  section.appendChild(head);
  return section;
}

function createTelemetryGrid(cells: readonly TelemetryCell[]): HTMLElement {
  const grid = document.createElement('div');
  grid.className = 'ticket-grid';

  for (const cell of cells) {
    const item = document.createElement('div');
    item.className = cell.wide === true ? 'ticket-cell is-wide' : 'ticket-cell';

    const label = document.createElement('span');
    label.className = 'ticket-cell-label';
    label.textContent = cell.label;

    const value = document.createElement('span');
    value.className = 'ticket-cell-value';
    value.textContent = cell.value;
    if (cell.tone !== undefined) {
      value.dataset.tone = cell.tone;
    }

    item.append(label, value);
    grid.appendChild(item);
  }

  return grid;
}

function createBayerMeter(meter: BayerMeter): HTMLElement {
  const block = document.createElement('div');
  block.className = 'bayer-block';

  const meta = document.createElement('div');
  meta.className = 'bayer-meta';

  const label = document.createElement('span');
  label.className = 'bayer-label';
  label.textContent = meter.label;

  const value = document.createElement('span');
  value.className = 'bayer-value';
  value.textContent = meter.valueText;

  meta.append(label, value);

  const bar = document.createElement('div');
  bar.className = 'bayer-bar';

  const fill = document.createElement('div');
  fill.className = 'bayer-fill';
  fill.dataset.tone = meter.tone;
  const clampedPct = Math.max(0, Math.min(100, meter.pct));
  fill.style.width = `${clampedPct.toFixed(1)}%`;
  bar.appendChild(fill);

  if (meter.thresholdPct !== undefined) {
    const marker = document.createElement('div');
    marker.className = 'bayer-threshold';
    marker.style.left = `${Math.max(0, Math.min(100, meter.thresholdPct)).toFixed(1)}%`;
    bar.appendChild(marker);
  }

  block.append(meta, bar);
  return block;
}

function createNote(text: string): HTMLElement {
  const note = document.createElement('p');
  note.className = 'ticket-note';
  note.textContent = text;
  return note;
}

function createReferencesSection(references: readonly ClientReference[]): HTMLElement {
  const section = createSection('Lighthouse Source Citations', `${LIGHTHOUSE_COMMIT.slice(0, 7)}`);
  const list = document.createElement('div');
  list.className = 'ref-list';

  for (const ref of references) {
    const anchor = document.createElement('a');
    anchor.className = 'ref-chip';
    anchor.href = formatLighthouseRefUrl(ref);
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';

    const textWrap = document.createElement('span');
    textWrap.className = 'ref-chip-text';

    const fileSpan = document.createElement('span');
    fileSpan.className = 'ref-chip-file';
    fileSpan.textContent =
      ref.line === undefined ? shortenPath(ref.file) : `${shortenPath(ref.file)}:${ref.line}`;

    const sep = document.createTextNode(' · ');

    const symSpan = document.createElement('span');
    symSpan.className = 'ref-chip-sym';
    symSpan.textContent = ref.symbol;

    textWrap.append(fileSpan, sep, symSpan);

    const arrow = document.createElement('span');
    arrow.className = 'ref-chip-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '↗';

    anchor.append(textWrap, arrow);
    list.appendChild(anchor);
  }

  section.appendChild(list);
  return section;
}

function createReorgChecklistSection(snapshot: GlamsterdamSnapshot): HTMLElement | null {
  const evalResult = snapshot.block.reorgEvaluation;
  if (evalResult === null) {
    return null;
  }

  const section = createSection(
    'Proposer Reorg Preconditions',
    evalResult.shouldReorg ? '7/7 PASS' : `${7 - evalResult.failedConditions.length}/7`,
  );
  const ul = document.createElement('ul');
  ul.className = 'ticket-list';

  for (const key of REORG_CONDITION_ORDER) {
    const passed = evalResult.conditions[key];
    const li = document.createElement('li');
    li.className = 'ticket-list-item';

    const main = document.createElement('span');
    main.className = 'ticket-list-main';
    main.textContent = REORG_CONDITION_LABELS[key];

    const tag = document.createElement('span');
    tag.className = 'ticket-list-tag';
    tag.dataset.tone = passed ? 'positive' : 'danger';
    tag.textContent = passed ? 'PASS' : 'FAIL';

    li.append(main, tag);
    ul.appendChild(li);
  }

  section.appendChild(ul);
  return section;
}

interface TicketViewModel {
  readonly eyebrow: string;
  readonly title: string;
  readonly badge: string;
  readonly badgeTone: DrawerTone;
  readonly subtitle: string;
  readonly barcodeSeed: string;
  readonly serialLeft: string;
  readonly serialRight: string;
  readonly sections: readonly HTMLElement[];
}

function buildBlockTicket(
  entity: InspectableBlock,
  snapshot: GlamsterdamSnapshot,
): TicketViewModel {
  const missed = entity.root === 'MISSED';
  const verdict = missed ? 'MISSED' : snapshot.ptc.verdict;
  const badgeTone: DrawerTone =
    verdict === 'FULL'
      ? 'positive'
      : verdict === 'EMPTY'
        ? 'danger'
        : verdict === 'MISSED'
          ? 'warning'
          : 'accent';

  const boostText = snapshot.block.proposerBoostApplied
    ? `+${snapshot.block.proposerBoostPct}% APPLIED`
    : (snapshot.block.proposerBoostSuppressedReason ?? 'INACTIVE');

  const telemetry = createSection('BeaconBlockGloas Telemetry', `EP ${entity.epoch}`);
  telemetry.appendChild(
    createTelemetryGrid([
      { label: 'BeaconBlockGloas Root', value: entity.root, wide: true },
      { label: 'Slot / Epoch', value: `${entity.slot} / Ep ${entity.epoch}` },
      { label: 'EIP-7843 slot_number', value: String(entity.slotNumber) },
      { label: 'Proposer', value: `Validator #${entity.proposerIndex}` },
      {
        label: 'Proposer Boost',
        value: boostText,
        tone: snapshot.block.proposerBoostApplied ? 'positive' : 'warning',
      },
      { label: 'Parent Root', value: entity.parentRoot, wide: true },
      {
        label: 'Parent Payload Status',
        value: entity.parentPayloadStatus,
        tone: entity.parentPayloadStatus === 'FULL' ? 'positive' : 'warning',
      },
      {
        label: 'Arrival Time',
        value: entity.arrivedMs === null ? 'NOT PROPOSED' : `${entity.arrivedMs}ms`,
      },
      {
        label: 'Committed Bid',
        value: `${entity.bidValueEth.toFixed(3)} ETH (${snapshot.winningBid.builderName})`,
      },
      {
        label: 'parent_execution_requests',
        value: `${entity.parentExecutionRequestsCount} settled`,
      },
      {
        label: 'EIP-7928 block_access_list',
        value: `${snapshot.payload.blockAccessListEntries} entries`,
      },
      {
        label: 'Envelope State Mutation',
        value: '0 (deferred to next block)',
        tone: 'accent',
      },
    ]),
  );

  const daSection = createSection('PeerDAS & Execution Envelope');
  const colPct = (snapshot.payload.columnsAvailable / snapshot.payload.totalColumns) * 100;
  daSection.appendChild(
    createBayerMeter({
      label: 'PeerDAS Data Columns',
      valueText: `${snapshot.payload.columnsAvailable} / ${snapshot.payload.totalColumns}`,
      pct: colPct,
      thresholdPct: 50,
      tone: snapshot.payload.columnsAvailable >= snapshot.payload.totalColumns ? 'positive' : 'warning',
    }),
  );
  daSection.appendChild(
    createNote(
      'In Gloas ePBS, BeaconBlockGloas commits only to SignedExecutionPayloadBidGloas and settles the parent payload. Envelope verification mutates zero beacon state.',
    ),
  );

  const sections: HTMLElement[] = [telemetry, daSection];
  const reorgSection = createReorgChecklistSection(snapshot);
  if (reorgSection !== null) {
    sections.push(reorgSection);
  }
  sections.push(createReferencesSection(entity.references));

  return {
    eyebrow: 'BEACON BLOCK · GLOAS',
    title: `Slot ${entity.slot}`,
    badge: verdict,
    badgeTone,
    subtitle: snapshot.scenarioNote,
    barcodeSeed: `block:${entity.slot}:${entity.root}`,
    serialLeft: `SLOT-${entity.slot}`,
    serialRight: `GLOAS · ${entity.root.slice(0, 10)}`,
    sections,
  };
}

function buildPtcTicket(entity: InspectablePtc, snapshot: GlamsterdamSnapshot): TicketViewModel {
  const verdict = snapshot.ptc.verdict;
  const badgeTone: DrawerTone =
    verdict === 'FULL'
      ? 'positive'
      : verdict === 'EMPTY'
        ? 'danger'
        : verdict === 'SKIPPED'
          ? 'warning'
          : 'accent';

  const meters = createSection('512-Validator PTC Thresholds', `REQ > ${entity.threshold}`);
  meters.appendChild(
    createBayerMeter({
      label: 'payload_present Votes',
      valueText: `${entity.payloadPresentVotes} / ${entity.size}`,
      pct: (entity.payloadPresentVotes / entity.size) * 100,
      thresholdPct: (entity.threshold / entity.size) * 100,
      tone: entity.payloadTimely ? 'positive' : entity.payloadUntimely ? 'danger' : 'accent',
    }),
  );
  meters.appendChild(
    createBayerMeter({
      label: 'blob_data_available Votes',
      valueText: `${entity.blobDataAvailableVotes} / ${entity.size}`,
      pct: (entity.blobDataAvailableVotes / entity.size) * 100,
      thresholdPct: (entity.threshold / entity.size) * 100,
      tone: entity.daTimely ? 'positive' : entity.daUntimely ? 'danger' : 'accent',
    }),
  );

  const telemetry = createSection('ProtoArray PTC Decision');
  telemetry.appendChild(
    createTelemetryGrid([
      { label: 'Committee Size', value: `${entity.size} validators` },
      { label: 'Strict Threshold', value: `> ${entity.threshold} votes` },
      { label: 'Participation', value: `${entity.participation} / ${entity.size}` },
      { label: 'PTC Verdict', value: verdict, tone: badgeTone },
      {
        label: 'payload_present',
        value: entity.payloadTimely ? 'TIMELY (> 256)' : entity.payloadUntimely ? 'UNTIMELY' : 'PENDING',
        tone: entity.payloadTimely ? 'positive' : entity.payloadUntimely ? 'danger' : 'neutral',
      },
      {
        label: 'blob_data_available',
        value: entity.daTimely ? 'TIMELY (> 256)' : entity.daUntimely ? 'UNTIMELY' : 'PENDING',
        tone: entity.daTimely ? 'positive' : entity.daUntimely ? 'danger' : 'neutral',
      },
      {
        label: 'should_build_on_full',
        value: entity.shouldBuildOnFull ? 'true -> (B, FULL)' : 'false -> (B, EMPTY)',
        tone: entity.shouldBuildOnFull ? 'positive' : 'danger',
      },
      {
        label: 'should_extend_payload',
        value: entity.shouldExtendPayload ? 'true (tiebreaker 2)' : 'false (tiebreaker 0)',
        tone: entity.shouldExtendPayload ? 'positive' : 'warning',
      },
    ]),
  );

  const noteSection = createSection('Fork-Choice Rule');
  noteSection.appendChild(
    createNote(
      'Both payload_present > 256 AND blob_data_available > 256 must pass independently. Missing PeerDAS columns alone forces should_build_on_full = false and routes the next proposer to (B, EMPTY).',
    ),
  );

  return {
    eyebrow: 'PAYLOAD TIMELINESS COMMITTEE',
    title: `PTC · Slot ${entity.slot}`,
    badge: verdict,
    badgeTone,
    subtitle: '512-validator committee evaluating execution payload timeliness and PeerDAS availability at 9.0s.',
    barcodeSeed: `ptc:${entity.slot}:${entity.payloadPresentVotes}:${entity.blobDataAvailableVotes}`,
    serialLeft: `PTC-512 · SLOT ${entity.slot}`,
    serialRight: `FULL=${snapshot.ptc.tiebreakerFull} EMPTY=${snapshot.ptc.tiebreakerEmpty}`,
    sections: [meters, telemetry, noteSection, createReferencesSection(entity.references)],
  };
}

function buildAttestersTicket(
  entity: InspectableAttesters,
  snapshot: GlamsterdamSnapshot,
): TicketViewModel {
  const quorumPct = (BUILDER_PAYMENT_THRESHOLD_NUMERATOR / BUILDER_PAYMENT_THRESHOLD_DENOMINATOR) * 100;
  const meterSection = createSection('Committee Weight & Builder Payment Quorum', `REQ >= ${quorumPct}%`);
  meterSection.appendChild(
    createBayerMeter({
      label: 'Slot Attestation Participation',
      valueText: `${entity.participationPct.toFixed(1)}%`,
      pct: entity.participationPct,
      thresholdPct: quorumPct,
      tone: entity.builderPaymentQuorumReached ? 'positive' : 'warning',
    }),
  );
  meterSection.appendChild(
    createBayerMeter({
      label: 'Sync Committee Participation',
      valueText: `${snapshot.attestation.syncCommitteeVotes} / ${SYNC_COMMITTEE_SIZE} (${entity.syncCommitteeParticipationPct.toFixed(1)}%)`,
      pct: entity.syncCommitteeParticipationPct,
      tone: 'accent',
    }),
  );

  const indexMeaning = entity.isSameSlot
    ? '0 -> Same-slot vote on (B, PENDING)'
    : entity.dataIndex === 1
      ? '1 -> Ancestor payload FULL'
      : '0 -> Ancestor payload EMPTY';

  const telemetry = createSection('Attestation Telemetry');
  telemetry.appendChild(
    createTelemetryGrid([
      { label: 'Slot -> Target Slot', value: `${entity.slot} -> ${entity.targetSlot}` },
      { label: 'Vote Mode', value: entity.isSameSlot ? 'Same-Slot' : 'Non-Same-Slot' },
      { label: 'data.index Overloading', value: indexMeaning, wide: true, tone: 'accent' },
      {
        label: 'Builder Payment Quorum',
        value: entity.builderPaymentQuorumReached ? 'REACHED (>= 60%)' : 'BELOW 60%',
        tone: entity.builderPaymentQuorumReached ? 'positive' : 'warning',
      },
      {
        label: 'Target Fork Status',
        value: `(B, ${snapshot.attestation.targetStatus})`,
      },
    ]),
  );

  const noteSection = createSection('Gloas data.index Semantics');
  noteSection.appendChild(
    createNote(
      'Same-slot attestations must set data.index = 0 on (B, PENDING). On missed slots, attesters vote for the ancestor and overload data.index = 1 for FULL or 0 for EMPTY. Once committee support reaches 60%, the winning builder owes its bid unconditionally.',
    ),
  );

  return {
    eyebrow: 'CONSENSUS ATTESTERS',
    title: `Committee · Slot ${entity.slot}`,
    badge: `data.index = ${entity.dataIndex}`,
    badgeTone: entity.isSameSlot ? 'accent' : 'warning',
    subtitle: 'Due at 3.0s (2500 bps) to lock the beacon block header and enforce builder payment quorum.',
    barcodeSeed: `attesters:${entity.slot}:${entity.targetSlot}:${entity.dataIndex}`,
    serialLeft: `ATTEST · SLOT ${entity.slot}`,
    serialRight: `IDX=${entity.dataIndex}`,
    sections: [meterSection, telemetry, noteSection, createReferencesSection(entity.references)],
  };
}

function buildForkNodeTicket(
  entity: InspectableForkNode,
  snapshot: GlamsterdamSnapshot,
): TicketViewModel {
  const statusCode = PAYLOAD_STATUS_CODE[entity.status];
  const badge = entity.isHead ? 'HEAD' : entity.isOrphaned ? 'ORPHANED' : entity.status;
  const badgeTone: DrawerTone = entity.isHead
    ? 'positive'
    : entity.isOrphaned
      ? 'danger'
      : entity.status === 'FULL'
        ? 'positive'
        : entity.status === 'EMPTY'
          ? 'warning'
          : 'accent';

  const telemetry = createSection('ProtoNode::V29 Virtual State');
  telemetry.appendChild(
    createTelemetryGrid([
      { label: 'Virtual Tuple', value: `(B, ${entity.status})`, tone: badgeTone },
      { label: 'PayloadStatus Code', value: `${statusCode} (${entity.status})` },
      { label: 'Block Root', value: entity.root, wide: true },
      { label: 'Node ID', value: entity.nodeId, wide: true },
      { label: 'Slot', value: String(entity.slot) },
      { label: 'Effective Weight', value: `${entity.weightPct.toFixed(1)}%` },
      { label: 'Tiebreaker Score', value: String(entity.tiebreakerScore), tone: 'accent' },
      {
        label: 'Branch Role',
        value: entity.isHead ? 'CANONICAL HEAD' : entity.isOrphaned ? 'ORPHANED' : 'LIVE BRANCH',
        tone: badgeTone,
      },
    ]),
  );

  const noteSection = createSection('Zeroed Tip & Tiebreaker Rule');
  noteSection.appendChild(
    createNote(
      `At slot ${snapshot.slot}, Lighthouse zeroes virtual weight on (slot - 1, EMPTY) and (slot - 1, FULL) tips so get_payload_status_tiebreaker resolves ties deterministically: FULL = 2 when should_extend_payload passes (else 0), EMPTY = 1, PENDING = 0.`,
    ),
  );

  return {
    eyebrow: 'PROTO_ARRAY · V29 VIRTUAL NODE',
    title: `(B, ${entity.status}) · Slot ${entity.slot}`,
    badge,
    badgeTone,
    subtitle: 'Every Gloas beacon block expands into PENDING, EMPTY, and FULL virtual fork-choice nodes.',
    barcodeSeed: `fork:${entity.nodeId}:${entity.root}`,
    serialLeft: `V29-CODE-${statusCode}`,
    serialRight: `TB=${entity.tiebreakerScore} · SLOT ${entity.slot}`,
    sections: [telemetry, noteSection, createReferencesSection(entity.references)],
  };
}

function buildEpochTicket(entity: InspectableEpoch, snapshot: GlamsterdamSnapshot): TicketViewModel {
  const badgeTone: DrawerTone =
    entity.justificationState === 'FINALIZED'
      ? 'positive'
      : entity.justificationState === 'JUSTIFIED'
        ? 'accent'
        : 'warning';

  const ffgSection = createSection('Casper FFG Justification Register', '2/3 SUPERMAJORITY');
  ffgSection.appendChild(
    createBayerMeter({
      label: 'Target Checkpoint Weight',
      valueText: `${entity.targetWeightPct.toFixed(1)}%`,
      pct: entity.targetWeightPct,
      thresholdPct: 66.7,
      tone: entity.targetWeightPct >= 66.7 ? 'positive' : 'warning',
    }),
  );

  const bitsRow = document.createElement('div');
  bitsRow.className = 'ffg-bits';
  entity.justificationBits.forEach((bit, idx) => {
    const cell = document.createElement('div');
    cell.className = bit ? 'ffg-bit is-set' : 'ffg-bit';

    const idxEl = document.createElement('span');
    idxEl.className = 'ffg-bit-idx';
    idxEl.textContent = `bit[${idx}]`;

    const valEl = document.createElement('span');
    valEl.className = 'ffg-bit-val';
    valEl.textContent = bit ? '1' : '0';

    cell.append(idxEl, valEl);
    bitsRow.appendChild(cell);
  });
  ffgSection.appendChild(bitsRow);

  const telemetry = createSection('Epoch Settlement Summary');
  telemetry.appendChild(
    createTelemetryGrid([
      { label: 'Slot Span', value: `${entity.startSlot} - ${entity.endSlot}` },
      { label: 'FFG Status', value: entity.justificationState, tone: badgeTone },
      { label: 'Finalized Epoch', value: `Epoch ${snapshot.ffg.finalizedEpoch}` },
      { label: 'Current Justified', value: `Epoch ${snapshot.ffg.currentJustifiedEpoch}` },
      { label: 'Settled Payments', value: `${entity.settledPaymentsCount} records` },
      { label: 'Settled Volume', value: `${entity.settledTotalEth.toFixed(3)} ETH` },
    ]),
  );

  const matchingEpoch = snapshot.epochs.find((entry) => entry.epoch === entity.epoch);
  const paymentsSection = createSection('builder_pending_payments Ledger');
  const ul = document.createElement('ul');
  ul.className = 'ticket-list';

  if (matchingEpoch !== undefined && matchingEpoch.settledPayments.length > 0) {
    for (const record of matchingEpoch.settledPayments) {
      const li = document.createElement('li');
      li.className = 'ticket-list-item';

      const main = document.createElement('span');
      main.className = 'ticket-list-main';
      main.textContent = `Slot ${record.slot} · ${record.builderName} · ${record.amountEth.toFixed(3)} ETH`;

      const tag = document.createElement('span');
      tag.className = 'ticket-list-tag';
      tag.dataset.tone =
        record.status === 'SETTLED_ON_DELIVERY'
          ? 'positive'
          : record.status === 'CHARGED_AT_EPOCH_QUORUM'
            ? 'warning'
            : 'danger';
      tag.textContent =
        record.status === 'SETTLED_ON_DELIVERY'
          ? 'PAID ON DELIVERY'
          : record.status === 'CHARGED_AT_EPOCH_QUORUM'
            ? 'CHARGED >=60%'
            : 'EXPIRED <60%';

      li.append(main, tag);
      ul.appendChild(li);
    }
  } else if (entity.epoch === snapshot.epoch && snapshot.pendingPayments.length > 0) {
    for (const pending of snapshot.pendingPayments) {
      const li = document.createElement('li');
      li.className = 'ticket-list-item';

      const main = document.createElement('span');
      main.className = 'ticket-list-main';
      main.textContent = `Slot ${pending.slot} · ${pending.builderName} · ${pending.amountEth.toFixed(3)} ETH`;

      const tag = document.createElement('span');
      tag.className = 'ticket-list-tag';
      tag.dataset.tone = pending.alreadySettledOnDelivery ? 'positive' : 'warning';
      tag.textContent = pending.alreadySettledOnDelivery ? 'SETTLED' : 'PENDING EPOCH';

      li.append(main, tag);
      ul.appendChild(li);
    }
  } else {
    const li = document.createElement('li');
    li.className = 'ticket-list-item';
    const main = document.createElement('span');
    main.className = 'ticket-list-main';
    main.textContent = `Historical total settled: ${entity.settledTotalEth.toFixed(3)} ETH`;
    li.appendChild(main);
    ul.appendChild(li);
  }

  paymentsSection.appendChild(ul);

  return {
    eyebrow: 'CASPER FFG & EPOCH SETTLEMENT',
    title: `Epoch ${entity.epoch}`,
    badge: entity.justificationState,
    badgeTone,
    subtitle: 'Two consecutive 2/3 justified epochs finalize checkpoints; unpaid bids >= 60% are charged at epoch close.',
    barcodeSeed: `epoch:${entity.epoch}:${entity.justificationState}:${entity.settledTotalEth}`,
    serialLeft: `EPOCH-${entity.epoch}`,
    serialRight: `SLOTS ${entity.startSlot}..${entity.endSlot}`,
    sections: [ffgSection, telemetry, paymentsSection, createReferencesSection(entity.references)],
  };
}

function buildBuilderTicket(
  entity: InspectableBuilder,
  snapshot: GlamsterdamSnapshot,
): TicketViewModel {
  const badge = entity.isWinner ? 'AUCTION WINNER' : entity.isSelfBuild ? 'SELF-BUILD' : 'BIDDING';
  const badgeTone: DrawerTone = entity.isWinner ? 'positive' : entity.isSelfBuild ? 'accent' : 'neutral';

  const telemetry = createSection('Enshrined Builder Account');
  telemetry.appendChild(
    createTelemetryGrid([
      { label: 'Builder Label', value: entity.label },
      {
        label: 'Enshrined Index',
        value: entity.builderIndex === 'self-build' ? 'SELF_BUILD' : `#${entity.builderIndex}`,
      },
      { label: 'Enshrined Balance', value: `${entity.balanceEth.toFixed(4)} ETH`, tone: 'positive' },
      {
        label: 'Pending Payment',
        value: `${entity.pendingPaymentEth.toFixed(4)} ETH`,
        tone: entity.pendingPaymentEth > 0 ? 'warning' : 'neutral',
      },
      {
        label: 'Active Slot Bid',
        value: entity.activeBidValueEth === null ? 'NO ACTIVE BID' : `${entity.activeBidValueEth.toFixed(3)} ETH`,
        tone: entity.isWinner ? 'positive' : 'neutral',
      },
      { label: 'Slot Context', value: `Slot ${snapshot.slot} (Ep ${snapshot.epoch})` },
    ]),
  );

  const noteSection = createSection('ePBS Auction & Escrow');
  noteSection.appendChild(
    createNote(
      'Enshrined builders stake ETH inside the beacon state and gossip SignedExecutionPayloadBidGloas from -3.0s to 0.0s. Winning bids settle on delivery or are charged unconditionally at epoch close if block weight reaches 60%.',
    ),
  );

  return {
    eyebrow: 'ENSHRINED EPBS BUILDER',
    title: entity.label,
    badge,
    badgeTone,
    subtitle: entity.isSelfBuild
      ? 'Proposer local self-build fallback (0 ETH external bid).'
      : 'Enshrined protocol builder competing in the pre-slot Gloas auction.',
    barcodeSeed: `builder:${entity.builderId}:${entity.balanceEth}`,
    serialLeft: entity.builderId.toUpperCase(),
    serialRight: `BAL ${entity.balanceEth.toFixed(2)} ETH`,
    sections: [telemetry, noteSection, createReferencesSection(entity.references)],
  };
}

function buildProposerTicket(
  entity: InspectableProposer,
  snapshot: GlamsterdamSnapshot,
): TicketViewModel {
  const badge = entity.boostActive
    ? `+${entity.boostPct}% BOOST`
    : (entity.boostSuppressedReason ?? 'NO BOOST');
  const badgeTone: DrawerTone = entity.boostActive ? 'positive' : 'warning';

  const telemetry = createSection('Proposer Telemetry');
  telemetry.appendChild(
    createTelemetryGrid([
      { label: 'Validator Index', value: `#${entity.validatorIndex}` },
      { label: 'Assigned Slot', value: String(entity.slot) },
      {
        label: 'Proposer Score Boost',
        value: entity.boostActive ? `+${entity.boostPct}% ACTIVE` : '0% SUPPRESSED',
        tone: badgeTone,
      },
      {
        label: 'Suppression Reason',
        value: entity.boostSuppressedReason ?? 'NONE (TIMELY < 3000ms)',
      },
      {
        label: 'Selected Builder',
        value: entity.selectedBuilderName ?? 'NONE (SLOT MISSED)',
      },
      {
        label: 'Block Arrival',
        value: snapshot.block.arrivedMs === null ? 'MISSED' : `${snapshot.block.arrivedMs}ms`,
      },
    ]),
  );

  const sections: HTMLElement[] = [telemetry];
  const reorgSection = createReorgChecklistSection(snapshot);
  if (reorgSection !== null) {
    sections.push(reorgSection);
  }
  sections.push(createReferencesSection(entity.references));

  return {
    eyebrow: 'SLOT PROPOSER · EPBS COMMITTER',
    title: `Validator #${entity.validatorIndex}`,
    badge,
    badgeTone,
    subtitle: 'Seals the winning builder bid header into BeaconBlockGloas without waiting for execution.',
    barcodeSeed: `proposer:${entity.slot}:${entity.validatorIndex}`,
    serialLeft: `VAL-${entity.validatorIndex}`,
    serialRight: `SLOT ${entity.slot}`,
    sections,
  };
}

function buildChainSpecTicket(snapshot: GlamsterdamSnapshot): TicketViewModel {
  const includedSection = createSection('Included Glamsterdam (Gloas) EIPs', `${INCLUDED_EIPS.length} EIPS`);
  const includedList = document.createElement('ul');
  includedList.className = 'ticket-list';
  for (const eip of INCLUDED_EIPS) {
    const li = document.createElement('li');
    li.className = 'ticket-list-item';

    const main = document.createElement('span');
    main.className = 'ticket-list-main';
    main.textContent = eip.title;

    const tag = document.createElement('span');
    tag.className = 'ticket-list-tag';
    tag.dataset.tone = 'positive';
    tag.textContent = eip.id;

    li.append(main, tag);
    includedList.appendChild(li);
  }
  includedSection.appendChild(includedList);

  const excludedSection = createSection('Future Fork (Not in Glamsterdam)');
  const excludedList = document.createElement('ul');
  excludedList.className = 'ticket-list';
  for (const eip of EXCLUDED_FUTURE_EIPS) {
    const li = document.createElement('li');
    li.className = 'ticket-list-item';

    const main = document.createElement('span');
    main.className = 'ticket-list-main';
    main.textContent = `${eip.id} · ${eip.title}`;

    const tag = document.createElement('span');
    tag.className = 'ticket-list-tag';
    tag.dataset.tone = 'warning';
    tag.textContent = eip.targetFork;

    li.append(main, tag);
    excludedList.appendChild(li);
  }
  excludedSection.appendChild(excludedList);

  const telemetry = createSection('Active Simulation Context');
  telemetry.appendChild(
    createTelemetryGrid([
      { label: 'Client Reference', value: `${LIGHTHOUSE_REPO}@${LIGHTHOUSE_COMMIT.slice(0, 7)}`, wide: true },
      { label: 'Fork Name', value: ETHEREUM_GLAMSTERDAM_SPEC.forkName },
      { label: 'Slot Cadence', value: '12.0s (4 x 3.0s quarters)' },
      { label: 'Current Scenario', value: snapshot.scenarioDefinition.name, wide: true },
    ]),
  );

  return {
    eyebrow: 'LIGHTHOUSE GLOAS SPECIFICATION',
    title: 'Ethereum Glamsterdam',
    badge: 'GLOAS',
    badgeTone: 'accent',
    subtitle: ETHEREUM_GLAMSTERDAM_SPEC.tagline,
    barcodeSeed: `spec:glamsterdam:${LIGHTHOUSE_COMMIT}`,
    serialLeft: 'SPEC-GLOAS',
    serialRight: LIGHTHOUSE_COMMIT.slice(0, 10).toUpperCase(),
    sections: [
      telemetry,
      includedSection,
      excludedSection,
      createReferencesSection(ETHEREUM_GLAMSTERDAM_SPEC.references),
    ],
  };
}

function buildTicketForEntity(
  entity: InspectableEntity,
  snapshot: GlamsterdamSnapshot,
): TicketViewModel {
  switch (entity.kind) {
    case 'block':
      return buildBlockTicket(entity, snapshot);
    case 'ptc':
      return buildPtcTicket(entity, snapshot);
    case 'attesters':
      return buildAttestersTicket(entity, snapshot);
    case 'fork-node':
      return buildForkNodeTicket(entity, snapshot);
    case 'epoch':
      return buildEpochTicket(entity, snapshot);
    case 'builder':
      return buildBuilderTicket(entity, snapshot);
    case 'proposer':
      return buildProposerTicket(entity, snapshot);
    default: {
      const _exhaustive: never = entity;
      return _exhaustive;
    }
  }
}

function getEntityIdentityKey(entity: InspectableEntity): string {
  switch (entity.kind) {
    case 'builder':
      return `builder:${entity.builderId}`;
    case 'fork-node':
      return `fork-node:${entity.nodeId}`;
    case 'epoch':
      return `epoch:${entity.epoch}`;
    case 'block':
    case 'ptc':
    case 'attesters':
    case 'proposer':
      return entity.kind;
    default: {
      const _exhaustive: never = entity;
      return _exhaustive;
    }
  }
}

export class DrawerController {
  private readonly drawerEl: HTMLElement;
  private readonly scrimEl: HTMLElement;
  private readonly callbacks: DrawerCallbacks;
  private openState = false;
  private activeIdentityKey: string | null = null;
  private lastSpecScenario: ScenarioId | null = null;
  private readonly handleKeyDown: (event: KeyboardEvent) => void;
  private readonly handleScrimClick: () => void;

  constructor(drawerEl: HTMLElement, scrimEl: HTMLElement, callbacks: DrawerCallbacks = {}) {
    this.drawerEl = drawerEl;
    this.scrimEl = scrimEl;
    this.callbacks = callbacks;

    this.handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && this.openState) {
        this.close();
      }
    };

    this.handleScrimClick = (): void => {
      if (this.openState) {
        this.close();
      }
    };

    window.addEventListener('keydown', this.handleKeyDown);
    this.scrimEl.addEventListener('click', this.handleScrimClick);
  }

  open(entity: InspectableEntity, snapshot: GlamsterdamSnapshot): void {
    const model = buildTicketForEntity(entity, snapshot);
    this.lastSpecScenario = null;
    this.renderTicket(model, getEntityIdentityKey(entity));
  }

  openChainSpec(snapshot: GlamsterdamSnapshot): void {
    if (
      this.openState &&
      this.activeIdentityKey === 'spec' &&
      this.lastSpecScenario === snapshot.scenario
    ) {
      return;
    }
    this.lastSpecScenario = snapshot.scenario;
    const model = buildChainSpecTicket(snapshot);
    this.renderTicket(model, 'spec');
  }

  close(): void {
    if (!this.openState) {
      return;
    }
    this.openState = false;
    this.activeIdentityKey = null;
    this.lastSpecScenario = null;
    this.drawerEl.hidden = true;
    this.scrimEl.hidden = true;
    this.callbacks.onClose?.();
  }

  isOpen(): boolean {
    return this.openState;
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    this.scrimEl.removeEventListener('click', this.handleScrimClick);
  }

  private renderTicket(model: TicketViewModel, identityKey: string): void {
    let savedScrollTop = 0;
    if (this.openState && this.activeIdentityKey === identityKey) {
      const prevScroll = this.drawerEl.querySelector('.ticket-scroll');
      if (prevScroll instanceof HTMLElement) {
        savedScrollTop = prevScroll.scrollTop;
      }
    }

    const stubHead = document.createElement('div');
    stubHead.className = 'ticket-stub-head';

    const stubTop = document.createElement('div');
    stubTop.className = 'ticket-stub-top';

    const eyebrow = document.createElement('span');
    eyebrow.className = 'ticket-eyebrow';
    eyebrow.textContent = model.eyebrow;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ticket-close';
    closeBtn.textContent = 'ESC ×';
    closeBtn.setAttribute('aria-label', 'Close inspector drawer');
    closeBtn.addEventListener('click', () => this.close());

    stubTop.append(eyebrow, closeBtn);

    const titleRow = document.createElement('div');
    titleRow.className = 'ticket-title-row';

    const title = document.createElement('h2');
    title.className = 'ticket-title';
    title.textContent = model.title;

    const badge = document.createElement('span');
    badge.className = 'ticket-badge';
    badge.dataset.tone = model.badgeTone;
    badge.textContent = model.badge;

    titleRow.append(title, badge);

    const subtitle = document.createElement('p');
    subtitle.className = 'ticket-subtitle';
    subtitle.textContent = model.subtitle;

    stubHead.append(stubTop, titleRow, subtitle);

    const perf = document.createElement('div');
    perf.className = 'ticket-perf';
    perf.setAttribute('aria-hidden', 'true');
    const perfLine = document.createElement('div');
    perfLine.className = 'ticket-perf-line';
    perf.appendChild(perfLine);

    const scroll = document.createElement('div');
    scroll.className = 'ticket-scroll';
    for (const section of model.sections) {
      scroll.appendChild(section);
    }

    const foot = document.createElement('div');
    foot.className = 'ticket-barcode-foot';
    foot.appendChild(buildBarcodeSvg(model.barcodeSeed));

    const serialRow = document.createElement('div');
    serialRow.className = 'ticket-barcode-serial';

    const leftSerial = document.createElement('span');
    leftSerial.textContent = model.serialLeft;

    const rightSerial = document.createElement('span');
    rightSerial.textContent = model.serialRight;

    serialRow.append(leftSerial, rightSerial);
    foot.appendChild(serialRow);

    this.drawerEl.replaceChildren(stubHead, perf, scroll, foot);
    this.drawerEl.hidden = false;
    this.scrimEl.hidden = false;
    this.openState = true;
    this.activeIdentityKey = identityKey;
    if (savedScrollTop > 0) {
      scroll.scrollTop = savedScrollTop;
    }
  }
}
