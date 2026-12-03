"""Score table for the ready tier. The one place these numbers live.

A current-release label is the biggest single factor, but a ticket that is
clearly better on other counts (high weight, filed by a lead, a stakeholder
waiting) still outranks one with only the label.
"""

SCORE = {'weight': 20.0, 'release_current': 25.0, 'release_next': 8.0, 'release_someday': -10.0,
         'lead_author': 10.0, 'stakeholder': 10.0, 'activity_week': 8.0, 'activity_month': 4.0,
         'size_S': 6.0, 'size_M': 2.0, 'size_L': 0.0, 'assigned_to_me': 5.0}
