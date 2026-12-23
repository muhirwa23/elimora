# S5 Mathematics: Quadratic Functions

Course notes written for the Elimora demo. Licence: CC BY 4.0, Elimora Ltd.

## 1. What Is a Quadratic Function

A quadratic function is a function of the form f(x) = ax^2 + bx + c, where a, b and c are real numbers and a is not zero. The highest power of x is two, which is why it is called a function of degree two. If a were zero, the function would become linear, so the condition that a is not zero is part of the definition.

The numbers a, b and c are called coefficients. The number a is the leading coefficient, b is the coefficient of x, and c is the constant term. For example, in f(x) = 3x^2 - 5x + 2, the leading coefficient is 3, the coefficient of x is -5 and the constant term is 2.

The graph of every quadratic function is a curve called a parabola. A parabola is symmetric: it has a vertical line of symmetry called the axis of symmetry. The point where the axis of symmetry meets the parabola is the vertex, which is either the lowest point or the highest point of the graph.

Quadratic functions appear in many real situations. The height of a ball thrown into the air, the area of a rectangle whose length depends on its width, and the profit of a small business that changes its price can all be described by quadratic functions.

\pagebreak

## 2. The Shape of the Parabola

The sign of the leading coefficient a decides which way the parabola opens. When a is positive, the parabola opens upwards, like a cup, and the vertex is the minimum point. When a is negative, the parabola opens downwards, like a hill, and the vertex is the maximum point.

The size of a changes how wide the parabola is. When the absolute value of a is large, for example a = 5, the parabola is narrow and rises steeply. When the absolute value of a is small, for example a = 0.2, the parabola is wide and flat.

The constant term c gives the y-intercept. Because f(0) = a(0)^2 + b(0) + c = c, the graph always crosses the y-axis at the point (0, c). For f(x) = x^2 - 4x + 3, the y-intercept is the point (0, 3).

A useful first check when sketching is to look at a and c together: the sign of a tells you whether there is a minimum or a maximum, and c tells you where the curve crosses the vertical axis.

\pagebreak

## 3. Axis of Symmetry and Vertex

For f(x) = ax^2 + bx + c, the axis of symmetry is the vertical line x = -b / (2a). The vertex lies on this line, so the x-coordinate of the vertex is h = -b / (2a). To find the y-coordinate of the vertex, substitute h into the function: k = f(h).

Example. For f(x) = x^2 - 4x + 3, we have a = 1 and b = -4. The axis of symmetry is x = -(-4) / (2 times 1) = 2. Then f(2) = 4 - 8 + 3 = -1. The vertex is (2, -1), and because a is positive it is the minimum point of the graph.

The minimum value of f(x) = x^2 - 4x + 3 is therefore -1, reached when x = 2. In problems that ask for the smallest or largest value of a quantity, the vertex gives the answer.

\pagebreak

## 4. Vertex Form and Completing the Square

A quadratic can also be written in vertex form, f(x) = a(x - h)^2 + k, where (h, k) is the vertex. Vertex form makes the vertex easy to read: in f(x) = 2(x - 1)^2 + 5, the vertex is (1, 5).

To change from the standard form to vertex form we use a method called completing the square. For f(x) = x^2 + 6x + 5, take half of the coefficient of x, which is 3, and square it to get 9. Add and subtract 9: f(x) = x^2 + 6x + 9 - 9 + 5 = (x + 3)^2 - 4. The vertex is (-3, -4).

When the leading coefficient is not one, first factor it out of the terms with x. For f(x) = 2x^2 - 8x + 1, write f(x) = 2(x^2 - 4x) + 1 = 2(x^2 - 4x + 4) - 8 + 1 = 2(x - 2)^2 - 7. The vertex is (2, -7).

\pagebreak

## 5. Solving Quadratic Equations by Factorising

A quadratic equation has the form ax^2 + bx + c = 0. Its solutions are called roots, and they are the x-intercepts of the graph of y = ax^2 + bx + c.

Factorising works when the quadratic can be written as a product of two brackets. To solve x^2 - 5x + 6 = 0, find two numbers that multiply to 6 and add to -5. These numbers are -2 and -3, so x^2 - 5x + 6 = (x - 2)(x - 3). By the zero product rule, if a product of two numbers equals zero then at least one of them is zero. So x - 2 = 0 or x - 3 = 0, which gives x = 2 or x = 3.

A special case is the difference of two squares: x^2 - 9 = (x - 3)(x + 3), so the roots of x^2 - 9 = 0 are x = 3 and x = -3.

\pagebreak

## 6. The Quadratic Formula

Every quadratic equation ax^2 + bx + c = 0 can be solved with the quadratic formula: x = (-b plus or minus sqrt(b^2 - 4ac)) / (2a). The formula works even when the quadratic does not factorise neatly.

Example. Solve 2x^2 + 3x - 2 = 0. Here a = 2, b = 3 and c = -2. Then b^2 - 4ac = 9 + 16 = 25, and sqrt(25) = 5. So x = (-3 + 5) / 4 = 0.5 or x = (-3 - 5) / 4 = -2.

Always write down a, b and c with their signs before substituting. Most mistakes with the formula come from losing a negative sign.

\pagebreak

## 7. The Discriminant

The expression b^2 - 4ac under the square root is called the discriminant, often written with the Greek letter delta. The discriminant tells us how many real roots a quadratic equation has without solving it.

If the discriminant is positive, the equation has two different real roots and the parabola crosses the x-axis twice. If the discriminant is zero, the equation has exactly one repeated real root and the parabola touches the x-axis at its vertex. If the discriminant is negative, there are no real roots and the parabola does not meet the x-axis at all.

For example, x^2 + 2x + 5 = 0 has discriminant 4 - 20 = -16, which is negative, so it has no real roots.

\pagebreak

## 8. Applications: Maximum Area and Projectiles

Quadratics help us find the best value of a quantity. A farmer has 40 metres of fencing to make a rectangular pen. If the width is x metres, the length is 20 - x metres and the area is A(x) = x(20 - x) = -x^2 + 20x. Because a = -1 is negative, the area has a maximum at x = -20 / (2 times -1) = 10. The best pen is a 10 m by 10 m square with an area of 100 square metres.

A ball thrown upwards has height h(t) = -5t^2 + 20t + 1 metres after t seconds. The maximum height is reached at t = -20 / (2 times -5) = 2 seconds, and the maximum height is h(2) = -20 + 40 + 1 = 21 metres.
