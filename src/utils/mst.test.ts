import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MST_PRESETS,
  ROAD_ESTIMATE_FACTOR,
  buildGoogleMapsMultiStopUrl,
  computeMinimumSpanningTree,
  projectNodesToSvg,
} from './mst';

test('Kruskal and Prim produce identical minimum spanning tree total weights on real city presets', () => {
  for (const preset of MST_PRESETS) {
    const kruskal = computeMinimumSpanningTree(preset.nodes, {
      algorithm: 'kruskal',
      roadFactor: ROAD_ESTIMATE_FACTOR,
    });
    const prim = computeMinimumSpanningTree(preset.nodes, {
      algorithm: 'prim',
      startNodeId: preset.nodes[0].id,
      roadFactor: ROAD_ESTIMATE_FACTOR,
    });

    assert.equal(kruskal.mstEdges.length, preset.nodes.length - 1);
    assert.equal(prim.mstEdges.length, preset.nodes.length - 1);
    assert.equal(kruskal.mstTotalKm, prim.mstTotalKm);
    assert.ok(kruskal.mstTotalKm < kruskal.completeGraphTotalKm);
    assert.equal(kruskal.traversalOrder.length, preset.nodes.length);
  }
});

test('Kruskal skips cycle-creating edges and records step-by-step decisions', () => {
  const nodes = MST_PRESETS[1].nodes; // AP–TS corridor (6 cities -> 15 edges, 5 MST edges)
  const result = computeMinimumSpanningTree(nodes, { algorithm: 'kruskal', roadFactor: 1 });
  const accepted = result.steps.filter((s) => s.decision === 'accepted');
  const skipped = result.steps.filter((s) => s.decision === 'skipped_cycle');

  assert.equal(accepted.length, nodes.length - 1);
  assert.ok(skipped.length >= 1, 'Expected at least one cycle edge to be skipped');
  assert.ok(result.steps[result.steps.length - 1].runningTotalKm === result.mstTotalKm);
});

test('Prim respects chosen start node as first stop in traversal order', () => {
  const nodes = MST_PRESETS[0].nodes;
  const start = nodes[2]; // Golconda Fort
  const result = computeMinimumSpanningTree(nodes, {
    algorithm: 'prim',
    startNodeId: start.id,
  });
  assert.equal(result.startNodeId, start.id);
  assert.equal(result.traversalOrder[0].node.id, start.id);
  assert.equal(result.traversalOrder[0].order, 1);
});

test('Handles fewer than 2 nodes safely without crashing', () => {
  const empty = computeMinimumSpanningTree([]);
  assert.equal(empty.mstEdges.length, 0);
  assert.equal(empty.mstTotalKm, 0);

  const single = computeMinimumSpanningTree([MST_PRESETS[0].nodes[0]]);
  assert.equal(single.mstEdges.length, 0);
  assert.equal(single.traversalOrder.length, 1);
});

test('projectNodesToSvg keeps projected nodes cleanly inside viewport padding', () => {
  const projected = projectNodesToSvg(MST_PRESETS[2].nodes, 800, 440, 60);
  assert.equal(projected.length, MST_PRESETS[2].nodes.length);
  for (const p of projected) {
    assert.ok(p.x >= 60 && p.x <= 740, `x out of bounds: ${p.x}`);
    assert.ok(p.y >= 60 && p.y <= 380, `y out of bounds: ${p.y}`);
  }
});

test('buildGoogleMapsMultiStopUrl builds valid directions URL with waypoints', () => {
  const result = computeMinimumSpanningTree(MST_PRESETS[0].nodes);
  const url = buildGoogleMapsMultiStopUrl(result.traversalOrder);
  assert.ok(url);
  assert.ok(url.startsWith('https://www.google.com/maps/dir/?'));
  assert.ok(url.includes('waypoints='));
});
