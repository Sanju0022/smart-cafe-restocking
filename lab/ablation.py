"""Ablation: how much each accuracy fix adds (exact expected monthly profit, 8 seeds)."""
import numpy as np, random, cafe, json, time
from cafe import CafeSim
import agent, agent_v2
from optimal import expected_monthly_profit, best_monthly_profit
best = best_monthly_profit(CafeSim())
SEEDS = 8
cfgs = [
 ("Original lab agent", None),
 ("+ terminal fix (tested, then dropped)", dict(exploring_starts=False, visit_alpha=False, double_q=False, terminal_fix=True, ensemble=1)),
 ("+ exploring starts", dict(exploring_starts=True, visit_alpha=False, double_q=False, terminal_fix=False, ensemble=1)),
 ("+ per-visit learning rate", dict(exploring_starts=True, visit_alpha=True, double_q=False, terminal_fix=False, ensemble=1)),
 ("+ Double Q-learning", dict(exploring_starts=True, visit_alpha=True, double_q=True, terminal_fix=False, ensemble=1)),
 ("+ ensemble of 3", dict(exploring_starts=True, visit_alpha=True, double_q=True, terminal_fix=False, ensemble=3)),
]
rows=[]
for name,cfg in cfgs:
    vals=[]; vals_s=[]; Ss=[]
    for sd in range(SEEDS):
        cafe.rng=np.random.default_rng(100+sd); random.seed(100+sd)
        env=CafeSim(); t=time.time()
        if cfg is None: Q,_=agent.train(env)
        else: Q,_=agent_v2.train(env, seed=100+sd, **cfg)
        p=agent_v2.policy_from_Q(Q); vals.append(expected_monthly_profit(env,p))
        ps,S=agent_v2.structured_policy(Q); vals_s.append(expected_monthly_profit(env,ps)); Ss.append(S)
    rows.append(dict(config=name, profit=np.mean(vals), pct=100*np.mean(vals)/best, worst=np.min(vals),
                     structured=np.mean(vals_s), structured_pct=100*np.mean(vals_s)/best, S=Ss))
    print(rows[-1], flush=True)
json.dump(dict(best=best, rows=rows), open('ablation.json','w'), default=float, indent=1)
