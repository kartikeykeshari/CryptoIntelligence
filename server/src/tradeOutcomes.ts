import type { PipelineStage } from 'mongoose';

function countHits(event: string, target?: number) {
  const eventHit = { $in: [event, '$eventTypes'] };
  const hit = target === undefined ? eventHit : { $or: [eventHit, { $in: [target, '$targetsHit'] }] };
  return { $sum: { $cond: [hit, 1, 0] } };
}

export const outcomeStages: PipelineStage.FacetPipelineStage[] = [
  { $project: { eventTypes: { $ifNull: ['$events.type', []] }, targetsHit: { $ifNull: ['$hitTargets', []] } } },
  { $group: { _id: null, totalOrders: { $sum: 1 },
    t1Hits: countHits('TARGET_1_HIT', 1), t2Hits: countHits('TARGET_2_HIT', 2),
    stopLossHits: { $sum: { $cond: [{ $or: [
      { $in: ['STOP_LOSS_HIT', '$eventTypes'] }, { $in: ['STOP_LOSS_2_HIT', '$eventTypes'] }
    ] }, 1, 0] } } } },
];

export function outcomeCountsFrom(counts?: Record<string, number>) {
  return { totalOrders: counts?.totalOrders ?? 0, t1Hits: counts?.t1Hits ?? 0, t2Hits: counts?.t2Hits ?? 0,
    stopLossHits: counts?.stopLossHits ?? 0 };
}
