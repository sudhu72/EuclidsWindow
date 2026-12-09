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
# logic (truth-table counts; the rest are judged by the tutor and checked as text)
from itertools import product as _prod
R["lg-rows"] = 2**4
R["lg-models"] = sum(1 for P, Q, Rr in _prod([0, 1], repeat=3) if P and (Q or Rr))
R["lg-taut"] = "yes" if all(((not P) or Q) or ((not Q) or P) for P, Q in _prod([0, 1], repeat=2)) else "no"
R["lg-valid"] = "invalid"
R["lg-order"] = "second-order"
R["lg-order2"] = "first-order"
R["lg-translate"] = "∀x (Student(x) → ∃y (Teacher(y) ∧ Admires(x, y)))"
R["lg-nodog"] = "∀x (Dog(x) → ¬Cat(x))"
R["lg-negate"] = "∃x ∀y ¬(x < y)"
R["lg-contra"] = "If the ground is not wet, it did not rain."
# discrete mathematics
R["d-subsets"] = 2**5
R["d-pigeon"] = 12 + 1
R["d-k6"] = comb(6, 2)
R["d-tree"] = 10 - 1
R["d-degree"] = 2*7
R["d-level"] = math.factorial(5)//(math.factorial(2)*math.factorial(2))
R["d-sum"] = sum(range(1, 101))
R["d-binom"] = comb(7, 3)
R["d-derange"] = sum((-1)**k*math.factorial(4)//math.factorial(k) for k in range(5))
fib = [1, 1]
while len(fib) < 10: fib.append(fib[-1]+fib[-2])
R["d-fib"] = fib[9]
R["d-union"] = 20+15-6
R["d-paths"] = comb(6, 3)
# linear algebra
M = sp.Matrix
R["m-det2"] = M([[3, 1], [4, 2]]).det()
R["m-det3"] = M([[1, 2, 3], [0, 1, 4], [5, 6, 0]]).det()
R["m-product"] = (M([[1, 2], [3, 4]])*M([[0, 1], [1, 0]]))[0, 0]
R["m-inverse"] = M([[2, 1], [5, 3]]).inv()[0, 1]
R["m-eigen"] = max(M([[2, 1], [1, 2]]).eigenvals())
R["m-dot"] = M([1, 2, 3]).dot(M([4, -5, 6]))
R["m-length"] = M([2, -3, 6]).norm()
R["m-angle"] = sp.deg(sp.acos(M([1, 0]).dot(M([1, 1]))/(M([1, 0]).norm()*M([1, 1]).norm())))
R["m-cross"] = M([1, 2, 3]).cross(M([4, 5, 6])).norm()
R["m-area"] = abs(M([[3, 1], [1, 2]]).det())
R["m-solve"] = M([[1, 2], [3, 4]]).LUsolve(M([5, 6]))[0]
R["m-rank"] = M([[1, 2], [2, 4]]).rank()
R["m-proj"] = M([3, 4]).dot(M([1, 0]))/M([1, 0]).norm()
# complex numbers
I = sp.I
R["z-mul"] = sp.expand((2+3*I)*(1-I))
R["z-mod"] = abs(3-4*I)
R["z-div"] = sp.simplify((1+I)/(1-I))
R["z-power"] = sp.expand((1+I)**4)
R["z-arg"] = sp.deg(sp.arg(-1+I))
R["z-roots"] = len(sp.roots(sp.Symbol("w")**3-8))
R["z-unity"] = sp.simplify(sum(sp.exp(2*sp.pi*I*k/5) for k in range(5)))
R["z-polar"] = sp.expand(2*(sp.cos(sp.pi/3)+I*sp.sin(sp.pi/3)))
R["z-conj"] = sp.expand((3+2*I)*(3-2*I))
R["z-euler"] = sp.exp(I*sp.pi)
# undergraduate core
from sympy.combinatorics import SymmetricGroup as _Sym
_S3 = _Sym(3)
R["u-s3order"] = _S3.order()
R["u-s3inv"] = sum(1 for g in _S3.elements if g.order() == 2)
R["u-z7gen"] = sp.n_order(3, 7)
R["u-units12"] = sp.totient(12)
R["u-subgroups12"] = sp.divisor_count(12)
_n = sp.Symbol("n", integer=True, positive=True)
R["u-geom"] = sp.summation(sp.Rational(1, 2)**_n, (_n, 1, sp.oo))
R["u-basel"] = sp.summation(1/_n**2, (_n, 1, sp.oo))
R["u-limsup"] = sp.limit(1 + 1/_n, _n, sp.oo)
_z = sp.Symbol("z")
R["u-residue"] = sp.residue(1/(_z**2 + 1), _z, sp.I)
R["u-contour"] = 2*sp.pi*sp.I*sp.residue(1/_z, _z, 0)
R["u-realint"] = sp.integrate(1/(1 + x**2), (x, -sp.oo, sp.oo))
R["u-newton"] = 1 - (1**2 - 2)/(2*1)
R["u-trap"] = 0.5*(0**2/2 + 0.5**2 + 1**2/2)
R["u-mle"] = sp.Rational(7, 10)
R["u-varunif"] = sp.integrate(x**2, (x, 0, 1)) - sp.integrate(x, (x, 0, 1))**2
R["u-expmean"] = sp.integrate(x*2*sp.exp(-2*x), (x, 0, sp.oo))
R["u-ode"] = sp.dsolve(sp.Eq(sp.Function("y")(x).diff(x), 2*sp.Function("y")(x)), sp.Function("y")(x), ics={sp.Function("y")(0): 3}).rhs.subs(x, 1)
# graduate
R["gr-cantor"] = sp.limit(sp.Rational(2, 3)**_n, _n, sp.oo)
R["gr-rationals"] = 0
R["gr-l2norm"] = sp.sqrt(sp.integrate(x**2, (x, 0, 1)))
R["gr-galois"] = 6  # splitting field Q(2^(1/3), ω): degree 3·2
R["gr-degree"] = sp.degree(sp.minimal_polynomial(sp.sqrt(2) + sp.sqrt(3), x), x)
R["gr-euler"] = 1 - 2 + 1  # torus as one vertex, two edges, one face
R["gr-homology"] = 2
R["gr-irreps"] = len(_S3.conjugacy_classes())  # irreducible representations = conjugacy classes
R["gr-curvature"] = sp.Rational(1, 2**2)
_P = sp.Matrix([[sp.Rational(9, 10), sp.Rational(1, 10)], [sp.Rational(1, 2), sp.Rational(1, 2)]])
_pi = (_P.T - sp.eye(2)).nullspace()[0]; _pi = _pi/sum(_pi)
R["gr-markov"] = _pi[0]
R["gr-brownian"] = 3
R["gr-dirichlet"] = 1  # sin(nx) has eigenvalue n^2; the smallest is n = 1
R["gr-opnorm"] = max(abs(e) for e in sp.Matrix([[2, 0], [0, 3]]).eigenvals())
R["gr-morphisms"] = 3**2
R["gr-fourier"] = sp.summation(1/(2*_n - 1)**2, (_n, 1, sp.oo))
