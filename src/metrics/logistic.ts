// Logistic regression fitted with iteratively reweighted least squares (Newton's method).
// Small and dependency-free, which suits a model with about 20 features.

export interface FitOptions {
  /** Ridge penalty on every coefficient except the intercept (column 0). */
  l2?: number;
  maxIterations?: number;
  tolerance?: number;
}

export function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

export function predict(coefficients: readonly number[], features: readonly number[]): number {
  let z = 0;
  for (let j = 0; j < coefficients.length; j++) z += coefficients[j]! * features[j]!;
  return sigmoid(z);
}

export function fitLogistic(X: number[][], y: number[], options: FitOptions = {}): number[] {
  const { l2 = 1e-3, maxIterations = 50, tolerance = 1e-9 } = options;
  const p = X[0]?.length ?? 0;
  let beta = new Array<number>(p).fill(0);

  for (let iter = 0; iter < maxIterations; iter++) {
    const hessian = Array.from({ length: p }, () => new Float64Array(p));
    const gradient = new Float64Array(p);

    for (let i = 0; i < X.length; i++) {
      const row = X[i]!;
      const mu = predict(beta, row);
      const w = Math.max(mu * (1 - mu), 1e-10);
      const r = y[i]! - mu;
      for (let j = 0; j < p; j++) {
        gradient[j]! += row[j]! * r;
        const wj = w * row[j]!;
        const hj = hessian[j]!;
        for (let k = 0; k <= j; k++) hj[k]! += wj * row[k]!;
      }
    }
    for (let j = 0; j < p; j++) {
      for (let k = 0; k < j; k++) hessian[k]![j] = hessian[j]![k]!;
      if (j > 0) {
        hessian[j]![j]! += l2;
        gradient[j]! -= l2 * beta[j]!;
      }
    }

    const step = solveSymmetric(hessian, gradient);
    beta = beta.map((b, j) => b + step[j]!);
    if (Math.max(...step.map(Math.abs)) < tolerance) break;
  }
  return beta;
}

/** Solves A x = b for a symmetric positive-definite A with a Cholesky factorization. */
function solveSymmetric(A: Float64Array[], b: Float64Array): number[] {
  const n = b.length;
  const L = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i]![j]!;
      for (let k = 0; k < j; k++) sum -= L[i]![k]! * L[j]![k]!;
      if (i === j) {
        if (sum <= 0) throw new Error("Matrix isn't positive definite. Increase l2.");
        L[i]![i] = Math.sqrt(sum);
      } else {
        L[i]![j] = sum / L[j]![j]!;
      }
    }
  }
  const z = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let sum = b[i]!;
    for (let k = 0; k < i; k++) sum -= L[i]![k]! * z[k]!;
    z[i] = sum / L[i]![i]!;
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = z[i]!;
    for (let k = i + 1; k < n; k++) sum -= L[k]![i]! * x[k]!;
    x[i] = sum / L[i]![i]!;
  }
  return x;
}

export function logLoss(probabilities: number[], outcomes: number[]): number {
  let total = 0;
  for (let i = 0; i < outcomes.length; i++) {
    const p = Math.min(Math.max(probabilities[i]!, 1e-15), 1 - 1e-15);
    total -= outcomes[i]! ? Math.log(p) : Math.log(1 - p);
  }
  return total / outcomes.length;
}

/** Area under the ROC curve, computed from ranks (ties get the average rank). */
export function auc(probabilities: number[], outcomes: number[]): number {
  const order = probabilities.map((p, i) => [p, outcomes[i]!] as const).sort((a, b) => a[0] - b[0]);
  let rankSum = 0;
  let positives = 0;
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) {
      if (order[k]![1]) {
        rankSum += avgRank;
        positives++;
      }
    }
    i = j + 1;
  }
  const negatives = order.length - positives;
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}
