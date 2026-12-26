i

# Short Notes on Algorithms

Second edition. Prepared as an original test fixture for a local tutor.ii

# Preface

These notes cover recursion, tables, graphs and stacks. Each chapter ends with a worked case.1

# Chapter 1 Recursion

A recursive function solves a problem by calling itself on a smaller input. The base case stops the calls. Without a base case the call stack grows until it overflows.

Factorial of n is n times factorial of n minus 1, and factorial of 0 is 1.2

# Chapter 2 The 0/1 Knapsack Table

In the 0/1 knapsack problem each item may be chosen at most once. Let D[i,c] be the best value using the first i items with capacity at most c.

The previous row contains only the earlier items. After item i is taken, the remaining capacity must be filled from the previous row, because the current row may already contain item i.3

## 2.1 Filling the table

For every capacity c, compare skipping item i, which gives D[i-1,c], with taking it, which gives value plus D[i-1,c-weight]. If the weight is larger than c, the item cannot be taken.

The running time is O(nW) for n items and capacity W.4

# Chapter 3 Breadth-First Search

Breadth-first search visits a graph level by level. It keeps discovered vertices in a queue. In an unweighted graph the first time a vertex is reached gives the shortest path length.5

# Chapter 4 Stacks

A stack removes the most recently added element first. Push adds an element and pop removes the top element. Function calls use a stack to remember where to return.6

# Chapter 5 Gradient Descent

Gradient descent moves a parameter against the gradient. The learning rate sets the step length. If the learning rate is too large the updates can overshoot the minimum and diverge.