"""Vendor connections: server-side OAuth, encrypted token storage and pulls.

Status: Google Health API (v4, stable) is implemented up to the credential boundary and tested
only against fixtures modelled on its documentation. The Fitbit Web API was turned off on
2 November 2026 and is retired here (``RETIRED_PROVIDERS``). Garmin (partner-only, push based)
and Oura (needs a registered OAuth app) are not implemented. See backend/README.md
"Vendor connections".
"""
