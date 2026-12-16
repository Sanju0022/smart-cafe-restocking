import numpy as np, random, cafe, json
from cafe import CafeSim
import agent_v2
from optimal import expected_monthly_profit, best_monthly_profit
best = best_monthly_profit(CafeSim()); SEEDS = 8
cfgs = [
 ("Per-visit learning rate only", dict(exploring_starts=False, visit_alpha=True, double_q=False, ensemble=1)),
 ("Exploring starts + per-visit rate + ensemble of 3", dict(exploring_starts=True, visit_alpha=True, double_q=False, ensemble=3)),
 ("+ Double Q with optimistic start", dict(exploring_starts=True, visit_alpha=True, double_q=True, optimistic_init=True, ensemble=1)),
 ("Exploring starts + per-visit rate + optimistic start", dict(exploring_starts=True, visit_alpha=True, double_q=False, optimistic_init=True, ensemble=1)),
]
rows=[]
for name,cfg in cfgs:
    vals=[]; vals_s=[]
    for sd in range(SEEDS):
        cafe.rng=np.random.default_rng(100+sd); random.seed(100+sd)
        env=CafeSim(); Q,_=agent_v2.train(env, seed=100+sd, **cfg)
        vals.append(expected_monthly_profit(env, agent_v2.policy_from_Q(Q)))
        vals_s.append(expected_monthly_profit(env, agent_v2.structured_policy(Q)[0]))
    rows.append(dict(config=name, profit=np.mean(vals), pct=100*np.mean(vals)/best, worst=np.min(vals), structured_pct=100*np.mean(vals_s)/best))
    print(rows[-1], flush=True)
json.dump(rows, open('ablation2.json','w'), default=float, indent=1)
