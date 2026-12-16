"""
agent_v2.py — Q-learning with the accuracy fixes.

Same interface as agent.py (train(env, ...) -> Q, reward_curve; policy_from_Q(Q)),
so app.py can use it unchanged. Fixes, each switchable for ablation:

  exploring_starts  start each practice month at a random stock level, so rarely
                    seen states (stock 9+) get practised too
  visit_alpha       learning rate per (state, action) = 1 / visits^0.6, so common
                    situations settle and rare ones keep learning
  double_q          Double Q-learning: two tables, one picks the action and the other
                    scores it. Removes the optimism bias of max() on noisy rewards
  terminal_fix      no "tomorrow" value is added on the last day of the month
  optimistic_init   start Q-values high instead of at zero (see note in _train_one)
  ensemble          train N independent agents and average their Q-tables
  structured        tidy the policy into a clean "top up to S" rule; S is chosen
                    by the learned Q-values themselves (no outside knowledge)
"""
import numpy as np
import random


def _train_one(env, episodes, alpha, gamma, eps_start, eps_min, eps_decay,
               exploring_starts, visit_alpha, double_q, terminal_fix, optimistic_init, seed):
    rnd = random.Random(seed)
    S = env.max_stock + 1
    A = env.max_stock + 1
    # optimistic start: every Q-value begins at the best long-run profit the café could imagine
    # (full margin on every customer), so untried orders look promising until proven otherwise
    q0 = (env.price - env.order_cost) * env.mean_demand / (1 - gamma) if optimistic_init else 0.0
    QA = np.full((S, A), q0); QB = np.full((S, A), q0)
    N = np.zeros((S, A))
    eps = eps_start
    curve = []
    for _ in range(episodes):
        state = env.reset()
        if exploring_starts:
            env.stock = rnd.randint(0, env.max_stock)
            state = env.stock
        done = False; total = 0.0
        while not done:
            Qsum = QA[state] + QB[state] if double_q else QA[state]
            if rnd.random() < eps:
                action = rnd.randint(0, A - 1)
            else:
                best = np.flatnonzero(Qsum == Qsum.max())
                action = int(rnd.choice(list(best)))
            reward, nxt, done, _ = env.step(action)
            N[state, action] += 1
            a = (1.0 / N[state, action] ** 0.6) if visit_alpha else alpha
            future = 0.0 if (done and terminal_fix) else 1.0
            if double_q:
                if rnd.random() < 0.5:
                    a_star = int(np.argmax(QA[nxt]))
                    target = reward + gamma * future * QB[nxt, a_star]
                    QA[state, action] += a * (target - QA[state, action])
                else:
                    b_star = int(np.argmax(QB[nxt]))
                    target = reward + gamma * future * QA[nxt, b_star]
                    QB[state, action] += a * (target - QB[state, action])
            else:
                target = reward + gamma * future * np.max(QA[nxt])
                QA[state, action] += a * (target - QA[state, action])
            state = nxt; total += reward
        curve.append(total)
        eps = max(eps_min, eps * eps_decay)
    Q = (QA + QB) / 2 if double_q else QA
    return Q, N, curve


def train(env, episodes=15000, alpha=0.15, gamma=0.95,
          eps_start=1.0, eps_min=0.05, eps_decay=0.9998,
          exploring_starts=True, visit_alpha=True, double_q=False,
          terminal_fix=False, optimistic_init=False, ensemble=3, seed=None, return_visits=False):
    base = random.randrange(10**9) if seed is None else seed
    Qs, Ns, curves = [], [], []
    for k in range(ensemble):
        Q, N, c = _train_one(env, episodes, alpha, gamma, eps_start, eps_min, eps_decay,
                             exploring_starts, visit_alpha, double_q, terminal_fix, optimistic_init, base + k)
        Qs.append(Q); Ns.append(N); curves.append(c)
    Q = np.mean(Qs, axis=0)
    curve = list(np.mean(curves, axis=0))
    if return_visits:
        return Q, curve, np.sum(Ns, axis=0)
    return Q, curve


def policy_from_Q(Q):
    return np.argmax(Q, axis=1)


def structured_policy(Q, max_stock=None):
    """Tidy the learned table into 'order = max(S - stock, 0)'.
    S is the top-up level whose orders the agent itself rates best,
    summed over all stock levels below S (each counted once)."""
    n = Q.shape[0]
    max_stock = n - 1 if max_stock is None else max_stock
    best_S, best_score = 0, -np.inf
    for S in range(n):
        # advantage of following 'top up to S' vs the agent's own greedy choice, per state
        score = sum(Q[s, max(S - s, 0)] - Q[s].max() for s in range(n))
        if score > best_score:
            best_S, best_score = S, score
    return np.array([max(best_S - s, 0) for s in range(n)]), best_S
