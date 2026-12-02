"""VITALIQ device simulator: an operator console, a simulated watch, and the link between them.

Three processes take part in a demonstration:

    console (operator)  ->  watch (this package)  ->  phone (the VITALIQ app)

The console never speaks to the phone. It changes what the *watch* holds, and the phone
reads the watch over the local network, exactly as it would read a real paired device.
That separation is the point of the package: it is what makes the chain demonstrable
instead of a straight line from a laptop to a screen.
"""

__all__ = ["__version__"]

__version__ = "1.0.0"
