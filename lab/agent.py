"""
agent.py — Tabular Q-learning agent for the Smart Café.

Q[state, action] = expected long-run (discounted) profit of ordering `action`
units when `state` units are already on hand. The agent learns it purely
from the profit it experiences — it is never told the right order.
"""
import numpy as np
import random


def train(env, episodes=15000, alpha=0.15, gamma=0.95,
          eps_start=1.0, eps_min=0.05, eps_decay=0.9998):
    n_states = env.max_stock + 1      # stock can be 0..max_stock
    n_actions = env.max_stock + 1     # you can order 0..max_stock
    Q = np.zeros((n_states, n_actions))   # the Q-table starts knowing NOTHING
    eps = eps_start
    reward_curve = []

    for episode in range(episodes):
        state = env.reset()
        done = False
        total = 0
        while not done:
            # --- choose an action (epsilon-greedy): mostly best-known, sometimes random ---
            if random.random() < eps:
                action = random.randint(0, n_actions - 1)     # explore: any order 0..max
            else:
                action = int(np.argmax(Q[state]))             # exploit: best-known order for this stock

            reward, next_state, done, _ = env.step(action)

            # --- the Q-learning update (the heart of it) ---
            best_next = np.max(Q[next_state])
            Q[state, action] += alpha * (reward + gamma * best_next - Q[state, action])

            state = next_state
            total += reward
        reward_curve.append(total)
        eps = max(eps_min, eps * eps_decay)       # explore less as it learns
    return Q, reward_curve


def policy_from_Q(Q):
    # the learned strategy: for each stock level, the best order
    return np.argmax(Q, axis=1)
