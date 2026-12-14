import type { PipelineStage } from 'mongoose';

function countHits(event: string, target?: number) {
  const eventHit = { $in: [event, '$eventTypes'] };
  const hit = target === undefined ? eventHit : { $or: [eventHit, { $in: [target, '$targetsHit'] }] };
  return { $sum: { $cond: [hit, 1, 0] } };
}

export const outcomeStages: PipelineStage.FacetPipelineStage[] = [
  { $project: { eventTypes: { $ifNull: ['$events.type', []] }, targetsHit: { $ifNull: ['$hitTargets', []] } } },
  { $group: { _id: null, totalOrders: { $sum: 1 },
    t1Hits: countHits('TARGET_1_HIT', 1), t2Hits: countHits('TARGET_2_HIT', 2), t3Hits: countHits('TARGET_3_HIT', 3),
    sl1Hits: countHits('STOP_LOSS_1_HIT'), sl2Hits: countHits('STOP_LOSS_2_HIT'), legacyHits: countHits('STOP_LOSS_HIT') } },
];

export function outcomeCountsFrom(counts?: Record<string, number>) {
  return { totalOrders: counts?.totalOrders ?? 0, t1Hits: counts?.t1Hits ?? 0, t2Hits: counts?.t2Hits ?? 0,
    t3Hits: counts?.t3Hits ?? 0, sl1Hits: counts?.sl1Hits ?? 0, sl2Hits: counts?.sl2Hits ?? 0,
    stopLossHits: (counts?.legacyHits ?? 0) + (counts?.sl2Hits ?? 0) };
}
