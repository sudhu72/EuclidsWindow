"""Independent computation of every offline problem's answer (sympy / exact arithmetic),
used by test_practice_bank.py. Not a test module itself."""
from fractions import Fraction as F
from math import comb, gcd, prod, exp, sqrt, isclose, pi, e
import statistics as st
import sympy as sp
import math
x, y = sp.symbols("x y")
R = {}  # problem key -> independently computed answer
# calculus
V = x*(12-2*x)**2; crit = [c for c in sp.solve(sp.diff(V, x), x) if 0 < c < 6]; R["c-box"] = V.subs(x, crit[0])
R["c-tangent"] = sp.diff(x*sp.log(x), x).subs(x, sp.E)
R["c-limit"] = sp.limit(sp.sin(3*x)/x, x, 0)
R["c-integral"] = sp.integrate(3*x**2-2*x+1, (x, 0, 2))
R["c-area"] = sp.integrate(2*x-x**2, (x, 0, 2))
r = sp.symbols("r"); R["c-balloon"] = sp.Rational(100)/(4*sp.pi*25)
R["c-decay"] = round(0.5**(2000/5730), 3)
R["c-parts"] = sp.integrate(x*sp.exp(x), (x, 0, 1))
yp = sp.symbols("yp"); R["c-implicit"] = sp.solve(2*x+y+x*yp+2*y*yp, yp)[0].subs({x: 1, y: 2})
R["c-volume"] = sp.pi*sp.integrate(x, (x, 0, 4))
R["c-lhopital"] = sp.limit((sp.exp(x)-1-x)/x**2, x, 0)
R["c-average"] = sp.integrate(sp.sin(x), (x, 0, sp.pi))/sp.pi
# probability
R["p-dice7"] = F(sum(1 for a in range(1, 7) for b in range(1, 7) if a+b == 7), 36)
R["p-six"] = 1-F(5, 6)**4
R["p-bayes"] = F(99, 100)*F(1, 100)/(F(99, 100)*F(1, 100)+F(5, 100)*F(99, 100))
R["p-coins"] = F(comb(10, 3), 2**10)
R["p-die"] = F(sum(range(1, 7)), 6)
q = 1.0
for i in range(23): q *= (365-i)/365
R["p-birthday"] = round(1-q, 3)
R["p-aces"] = F(4, 52)*F(3, 51)
R["p-geometric"] = F(5, 6)**2*F(1, 6)
R["p-poisson"] = sp.exp(-2)
R["p-binvar"] = 20*0.3*0.7
R["p-boys"] = F(1, 3)  # {BB} out of {BB, BG, GB}
R["p-urns"] = F(1, 2)*F(3, 5)+F(1, 2)*F(1, 4)
# statistics
R["s-mean"] = st.mean([4, 8, 15, 16, 23, 42])
R["s-median"] = st.median([7, 3, 9, 1, 5, 11])
R["s-sd"] = st.pstdev([2, 4, 4, 4, 5, 5, 7, 9])
R["s-z"] = (86-70)/8
R["s-normal"] = round(0.5*(1+math.erf(1.96/math.sqrt(2))), 3)
R["s-ci"] = 50+1.96*12/6
xs, ys = [1, 2, 3, 4, 5], [2, 4, 5, 4, 5]
mx, my = st.mean(xs), st.mean(ys); R["s-slope"] = sum((a-mx)*(b-my) for a, b in zip(xs, ys))/sum((a-mx)**2 for a in xs)
R["s-var"] = st.variance([3, 5, 7])
R["s-se"] = 15/sqrt(25)
import math; R["s-samplesize"] = math.ceil(1.96**2*0.25/0.03**2)
R["s-ztest"] = (52-50)/(6/sqrt(36))
d = [2, 4, 6, 8, 10, 12, 14, 16]; R["s-iqr"] = st.median(d[4:])-st.median(d[:4])
# geometry
R["g-ladder"] = sqrt(13**2-5**2)
R["g-anglesum"] = 180-47-68
R["g-exterior"] = 120-50
R["g-isosceles"] = (180-40)/2
R["g-cointerior"] = 180-115
R["g-semicircle"] = sqrt(10**2-6**2)
R["g-triangle-half"] = 8*5/2
R["g-chords"] = F(4*6, 3)
R["g-shadow"] = F(2, 3)*18
R["g-converse"] = 90 if 9**2+40**2 == 41**2 else None
R["g-pentagon"] = (5-2)*180/5
R["g-central"] = 2*35
R["g-distance"] = sqrt((7-1)**2+(10-2)**2)
R["g-chord-centre"] = sqrt(10**2-(12/2)**2)
# number theory
R["n-gcd"] = gcd(1071, 462)
R["n-lcm"] = 12*18//gcd(12, 18)
R["n-perfect"] = 2**4*(2**5-1)
N = 2*3*5*7*11*13+1; R["n-euclid-prime"] = min(p for p in sp.primefactors(N))
R["n-mod"] = pow(2, 100, 7)
R["n-divisors"] = sp.divisor_count(360)
R["n-amicable"] = sum(sp.divisors(220))-220
R["n-lastdigit"] = pow(7, 2026, 10)
R["n-inverse"] = pow(7, -1, 26)
R["n-totient"] = sp.totient(100)
R["n-diophantine"] = sum(1 for yy in range(1, 10) if (47-5*yy) > 0 and (47-5*yy) % 3 == 0)
R["n-factor"] = max(sp.primefactors(221))
