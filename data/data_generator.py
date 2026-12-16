"""
data_generator.py — realistic sales history for a Dubai café with 4 perishables.

It simulates the *true* world (which the dashboard never sees) and writes only what
a café's POS and stock sheet would record:

  daily_sales.csv     one row per day per item (what staff would log)
  hourly_profile.csv  share of each item's sales by hour, from the POS, on normal
                      days and during Ramadan
  truth.csv           the hidden true demand (for checking the dashboard only)

Real-world effects included
  * Shelf life by age; staff sell oldest first but some customers pick the freshest -> waste
  * End-of-day markdown of stock that expires tonight
  * Pack sizes, supplier short or missed deliveries
  * Shared fridge for sandwiches, juice and milk (deliveries that do not fit are thrown out)
  * Milk on a standing order reviewed weekly
  * Weekday pattern (UAE weekend Sat-Sun), Dubai seasonality (quiet summer),
    Ramadan (daytime drop, iftar juice boom), Eid, National Day, New Year
  * Growth trend, random local events nobody wrote down
  * Churn: turned-away customers partly stop coming, then slowly return
  * Substitution: some customers who miss a croissant take a sandwich and vice versa
  * Hidden demand: on sell-out days only sales are known; sell-out time is noted
    on about 70% of those days
  * The historic manager orders by "last 7 days of sales + a bit", with a weekend bump
"""
import numpy as np, pandas as pd, datetime as dt, json

RNG = np.random.default_rng(2026)
START, END = dt.date(2025, 1, 1), dt.date(2026, 10, 19)
OPEN_H, CLOSE_H = 7, 22

ITEMS = {
    "croissant": dict(name="Butter croissant", price=12.0, cost=4.0, shelf=1, pack=6, fridge=0.0,
                      base=40, r=30, markdown=0.5, take=0.40, disposal=0.3, hold=0.0,
                      dow=[1.00, 0.95, 0.95, 1.00, 1.10, 1.35, 1.25], season_sens=1.0,
                      ramadan=0.55, eid=1.30, holiday=1.25, sub_to="sandwich", sub=0.20),
    "sandwich": dict(name="Chicken pesto sandwich", price=28.0, cost=11.0, shelf=2, pack=4, fridge=1.0,
                     base=24, r=25, markdown=0.5, take=0.30, disposal=0.5, hold=0.10,
                     dow=[1.15, 1.10, 1.10, 1.15, 1.00, 0.75, 0.70], season_sens=0.8,
                     ramadan=0.50, eid=0.80, holiday=0.90, sub_to="croissant", sub=0.15),
    "juice": dict(name="Fresh orange juice 330ml", price=18.0, cost=6.0, shelf=2, pack=6, fridge=0.5,
                  base=26, r=20, markdown=0.5, take=0.25, disposal=0.3, hold=0.05,
                  dow=[0.90, 0.90, 0.90, 0.95, 1.15, 1.35, 1.25], season_sens=-0.4,
                  ramadan=1.45, eid=1.35, holiday=1.30, sub_to=None, sub=0.0),
    "milk": dict(name="Fresh milk 1L (for drinks)", price=40.0, cost=6.5, shelf=4, pack=12, fridge=1.5,
                 base=18, r=40, markdown=0.0, take=0.0, disposal=0.2, hold=0.05,
                 dow=[1.00, 1.00, 1.00, 1.00, 1.10, 1.20, 1.15], season_sens=0.7,
                 ramadan=0.85, eid=1.20, holiday=1.20, sub_to=None, sub=0.0),
}
FRESH_PICK = {"croissant": 0.0, "sandwich": 0.35, "juice": 0.35, "milk": 0.10}
FRIDGE_SLOTS = 130          # sandwiches 1 slot, juice 0.5, milk 1.5
CHURN = dict(lost_share=0.12, visits_per_month=10, halflife_days=21)
SUPPLIER = dict(short_p=0.04, short_frac=0.5, miss_p=0.01)
SEASON = {1: 1.15, 2: 1.12, 3: 1.08, 4: 1.00, 5: 0.92, 6: 0.82, 7: 0.75, 8: 0.78,
          9: 0.90, 10: 1.00, 11: 1.10, 12: 1.18}

def drange(a, b):
    return [a + dt.timedelta(days=i) for i in range((b - a).days + 1)]

RAMADAN = set(drange(dt.date(2025, 3, 1), dt.date(2025, 3, 29)) + drange(dt.date(2026, 2, 18), dt.date(2026, 3, 19)))
EID = set(drange(dt.date(2025, 3, 30), dt.date(2025, 4, 1)) + drange(dt.date(2025, 6, 6), dt.date(2025, 6, 8)) +
          drange(dt.date(2026, 3, 20), dt.date(2026, 3, 22)) + drange(dt.date(2026, 5, 26), dt.date(2026, 5, 28)))
HOLIDAY = {dt.date(2025, 1, 1): "New Year", dt.date(2025, 12, 2): "National Day", dt.date(2025, 12, 3): "National Day",
           dt.date(2025, 12, 31): "New Year's Eve", dt.date(2026, 1, 1): "New Year"}
def day_label(d):
    if d in EID: return "Eid"
    if d in HOLIDAY: return HOLIDAY[d]
    return ""

# ---- intraday arrival profiles (share of a day's customers by hour, 7..21) ----
H = np.arange(OPEN_H, CLOSE_H)
def bump(c, w): return np.exp(-0.5 * ((H + 0.5 - c) / w) ** 2)
PROFILE = {
    "croissant": (bump(9, 1.6) + 0.35 * bump(16, 2.0)),
    "sandwich": (bump(13, 1.4) + 0.25 * bump(19, 1.5)),
    "juice": (bump(14, 2.5) + 0.4 * bump(10, 1.5)),
    "milk": (bump(9, 1.8) + 0.7 * bump(15.5, 2.5)),
}
PROFILE_RAMADAN = {k: (0.25 * v + bump(19.5, 1.3)) for k, v in PROFILE.items()}
for P in (PROFILE, PROFILE_RAMADAN):
    for k in P: P[k] = P[k] / P[k].sum()

def sold_out_time(profile, frac):
    """Clock time when cumulative arrivals reach `frac` of the day's demand."""
    cum = np.concatenate([[0], np.cumsum(profile)])
    i = int(np.searchsorted(cum, frac) - 1); i = min(max(i, 0), len(profile) - 1)
    within = (frac - cum[i]) / max(profile[i], 1e-9)
    return OPEN_H + i + float(np.clip(within, 0, 1))

def nb(mu, r):
    mu = max(mu, 0.01)
    return int(RNG.negative_binomial(r, r / (r + mu)))

def true_mean(key, d, t_index, lost):
    it = ITEMS[key]
    s = 1 + it["season_sens"] * (SEASON[d.month] - 1)
    m = it["base"] * it["dow"][d.weekday()] * s * (1 + 0.10 * t_index / 365)
    if d in RAMADAN: m *= it["ramadan"]
    if d in EID: m *= it["eid"]
    if d in HOLIDAY: m *= it["holiday"]
    return max(m - lost, 0.5)

STATE = {}

def main():
    days = drange(START, END)
    decay = 0.5 ** (1 / CHURN["halflife_days"])
    per_unmet = CHURN["lost_share"] * CHURN["visits_per_month"] / 30
    # stock by age: list index = days of life remaining after today (0 = expires tonight)
    stock = {k: [0] * it["shelf"] for k, it in ITEMS.items()}
    lost = {k: 0.0 for k in ITEMS}
    hist_sales = {k: [] for k in ITEMS}
    rows, truth = [], []
    # first delivery
    pending = {k: ITEMS[k]["pack"] * round(ITEMS[k]["base"] / ITEMS[k]["pack"]) for k in ITEMS}
    for ti, d in enumerate(days):
        event = RNG.random() < 0.02                       # local event nobody logged
        event_mult = RNG.uniform(1.3, 1.7) if event else 1.0
        # ---- morning delivery (ordered last night) ----
        ordered_today = dict(pending)
        recv = {}
        for k, it in ITEMS.items():
            o = pending[k]; u = RNG.random()
            if u < SUPPLIER["miss_p"]: rcv = 0
            elif u < SUPPLIER["miss_p"] + SUPPLIER["short_p"]: rcv = int(it["pack"] * np.floor(o * SUPPLIER["short_frac"] / it["pack"]))
            else: rcv = o
            recv[k] = rcv
            stock[k][it["shelf"] - 1] += rcv
        # fridge overflow: anything beyond fridge space is thrown out on arrival (logged as waste)
        overflow = {k: 0 for k in ITEMS}
        used = sum(ITEMS[k]["fridge"] * sum(stock[k]) for k in ITEMS)
        if used > FRIDGE_SLOTS:
            # remove new arrivals from whichever item takes the most fridge space
            while used > FRIDGE_SLOTS:
                cand = [k for k in ITEMS if ITEMS[k]["fridge"] > 0 and stock[k][ITEMS[k]["shelf"] - 1] > 0]
                if not cand: break
                k = max(cand, key=lambda c: ITEMS[c]["fridge"] * sum(stock[c]))
                stock[k][ITEMS[k]["shelf"] - 1] -= 1; overflow[k] += 1; used -= ITEMS[k]["fridge"]
        opening = {k: sum(stock[k]) for k in ITEMS}
        opening_exp = {k: stock[k][0] for k in ITEMS}
        # ---- demand ----
        demand = {k: nb(true_mean(k, d, ti, lost[k]) * event_mult, ITEMS[k]["r"]) for k in ITEMS}
        prof = PROFILE_RAMADAN if d in RAMADAN else PROFILE
        sold, unmet, sot = {}, {}, {}
        def sell(k, n):
            # most customers get the oldest unit (staff rotate stock), some reach for the freshest
            n_fresh = int(RNG.binomial(n, FRESH_PICK[k])); got = 0
            for order_, want in ((range(ITEMS[k]["shelf"]), n - n_fresh),
                                 (range(ITEMS[k]["shelf"] - 1, -1, -1), n_fresh)):
                g = 0
                for a in order_:
                    take = min(stock[k][a], want - g); stock[k][a] -= take; g += take
                got += g
            # a fresh-picker who found nothing fresh takes an older unit if there is one
            short = n - got
            for a in range(ITEMS[k]["shelf"]):
                take = min(stock[k][a], short); stock[k][a] -= take; got += take; short -= take
            return got
        for k in ITEMS:
            avail = sum(stock[k]); s = sell(k, demand[k]); sold[k] = s; unmet[k] = demand[k] - s
            sot[k] = sold_out_time(prof[k], s / demand[k]) if unmet[k] > 0 and demand[k] > 0 else None
        # substitution: some who missed one item take the other, if any is left
        subs = {k: 0 for k in ITEMS}
        for k, it in ITEMS.items():
            if it["sub_to"] and unmet[k] > 0:
                want = RNG.binomial(unmet[k], it["sub"]); got = sell(it["sub_to"], want)
                subs[it["sub_to"]] += got; sold[it["sub_to"]] += got
        # ---- evening: markdown expiring stock, then discard ----
        md, waste = {}, {}
        for k, it in ITEMS.items():
            exp_units = stock[k][0]
            md[k] = int(RNG.binomial(exp_units, it["take"])) if it["markdown"] > 0 else 0
            waste[k] = exp_units - md[k] + overflow[k]
            stock[k] = stock[k][1:] + [0]                   # age by a day
        closing = {k: sum(stock[k]) for k in ITEMS}
        # churn update
        for k in ITEMS:
            lost[k] = lost[k] * decay + per_unmet * unmet[k]
        # ---- manager's order for tomorrow ----
        tomorrow = d + dt.timedelta(days=1)
        for k, it in ITEMS.items():
            hist_sales[k].append(sold[k])
            avg7 = np.mean(hist_sales[k][-7:])
            bump_ = 1.2 if tomorrow.weekday() in (4, 5) and k in ("croissant", "juice") else 1.0
            cushion = {"croissant": 1.25, "sandwich": 1.30, "juice": 1.30, "milk": 1.35}[k]
            target = avg7 * cushion * bump_ * RNG.uniform(0.8, 1.25)
            usable = closing[k]                            # all closing stock is still good tomorrow
            o = max(0.0, target - usable)
            if k == "milk":
                # milk is a standing order, reviewed every Sunday from last week's usage
                if tomorrow.weekday() == 0 or "milk_standing" not in STATE:
                    STATE["milk_standing"] = int(it["pack"] * round(np.mean(hist_sales[k][-7:]) * 1.25 / it["pack"]))
                o = STATE["milk_standing"]
            pending[k] = int(it["pack"] * np.ceil(o / it["pack"] - 0.4))    # round to packs, a little under
            pending[k] = max(pending[k], 0)
        for k, it in ITEMS.items():
            t_out = sot[k]
            noted = t_out is not None and RNG.random() < 0.7
            rows.append(dict(date=d.isoformat(), item=k, opening_stock=opening[k], opening_expiring_today=opening_exp[k],
                             ordered=ordered_today[k], received=recv[k],
                             sold=sold[k], sold_markdown=md[k], wasted=waste[k], closing_stock=closing[k],
                             sold_out=int(t_out is not None),
                             sold_out_time=(f"{int(t_out):02d}:{int((t_out % 1) * 60):02d}" if noted else ""),
                             unit_price=it["price"], unit_cost=it["cost"],
                             is_ramadan=int(d in RAMADAN), holiday=day_label(d)))
            truth.append(dict(date=d.isoformat(), item=k, true_demand=demand[k], substitutes_in=subs[k],
                              lost_regulars_per_day=round(lost[k], 3), local_event=int(event)))
    pd.DataFrame(rows).to_csv("daily_sales.csv", index=False)
    pd.DataFrame(truth).to_csv("truth.csv", index=False)
    prof_rows = []
    for k in ITEMS:
        for i, h in enumerate(H):
            prof_rows.append(dict(item=k, hour=int(h), share_normal=round(float(PROFILE[k][i]), 4),
                                  share_ramadan=round(float(PROFILE_RAMADAN[k][i]), 4)))
    pd.DataFrame(prof_rows).to_csv("hourly_profile.csv", index=False)

if __name__ == "__main__":
    main()
    df = pd.read_csv("daily_sales.csv"); tr = pd.read_csv("truth.csv")
    print(df.groupby("item")[["ordered", "received", "sold", "sold_markdown", "wasted", "sold_out"]].mean().round(2))
    print(len(df), "rows;", df.date.min(), "→", df.date.max())
