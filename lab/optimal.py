"""
optimal.py — ground-truth benchmark (not part of the RL lab).

Because we wrote the simulator, we know the exact demand distribution, so we
can solve the café *exactly* with dynamic programming (value iteration).
This tells us the best any manager could possibly do, so we can judge how
close the Q-learning agent got.
"""
import numpy as np
from math import exp, lgamma, log


def poisson_pmf(lam, n):
    k = np.arange(n)
    return np.exp(k * log(lam) - lam - np.array([lgamma(i + 1) for i in k]))


def demand_pmf(env, n=60):
    base = poisson_pmf(env.mean_demand, n)
    extra = poisson_pmf(5, n)
    busy = np.convolve(base, extra)[:n]
    return (1 - env.busy_chance) * base + env.busy_chance * busy


def model(env):
    """Expected reward R[s,a] and transition matrix P[s,a,s'] of the simulator."""
    S = env.max_stock + 1
    pmf = demand_pmf(env)
    R = np.zeros((S, S)); P = np.zeros((S, S, S))
    for s in range(S):
        for a in range(S):
            avail = min(s + a, env.max_stock)
            for d, p in enumerate(pmf):
                sold = min(avail, d); short = max(d - avail, 0); left = avail - sold
                spoiled = int(round(env.spoil_frac * left)); carry = left - spoiled
                r = (sold * env.price - a * env.order_cost - left * env.holding_cost
                     - spoiled * env.spoilage_cost - short * env.stockout_penalty)
                R[s, a] += p * r; P[s, a, carry] += p
    return R, P


def value_iteration(env, gamma=0.95, tol=1e-9):
    R, P = model(env)
    V = np.zeros(env.max_stock + 1)
    while True:
        Q = R + gamma * P @ V
        V_new = Q.max(axis=1)
        if np.abs(V_new - V).max() < tol:
            return Q.argmax(axis=1), Q
        V = V_new


def best_monthly_profit(env):
    """Exact expected profit of the best possible (day-aware) plan over one month."""
    R, P = model(env)
    V = np.zeros(env.max_stock + 1)
    for _ in range(env.days):
        V = (R + P @ V).max(axis=1)
    return V[5]  # month starts with 5 units


def expected_monthly_profit(env, policy):
    """Exact expected monthly profit of a fixed stock->order rule (no simulation noise)."""
    R, P = model(env)
    S = np.arange(env.max_stock + 1)
    Rp = R[S, policy]; Pp = P[S, policy]
    V = np.zeros(env.max_stock + 1)
    for _ in range(env.days):
        V = Rp + Pp @ V
    return V[5]
