#include <stdio.h>
#include <stdlib.h>

// Solve a 3x3 linear system using Gaussian elimination
void solve_3x3(float A[3][3], float b[3], float x[3]) {
    // Forward elimination
    for (int i = 0; i < 3; ++i) {
        // Normalize the pivot row
        float diag = A[i][i];
        for (int j = i; j < 3; ++j) {
            A[i][j] /= diag;
        }
        b[i] /= diag;

        // Eliminate the current column from subsequent rows
        for (int k = i + 1; k < 3; ++k) {
            float factor = A[k][i];
            for (int j = i; j < 3; ++j) {
                A[k][j] -= factor * A[i][j];
            }
            b[k] -= factor * b[i];
        }
    }

    // Back substitution
    for (int i = 2; i >= 0; --i) {
        x[i] = b[i];
        for (int j = i + 1; j < 3; ++j) {
            x[i] -= A[i][j] * x[j];
        }
    }
}

void fit_regression(float* x, float* y, int m, float* coefficients) {
    // Initialize sums for A^T A and A^T b
    float S[5] = {0};  // Sums: S0 = sum(1), S1 = sum(x), ..., S4 = sum(x^4)
    float T[3] = {0};  // T: T0 = sum(y), T1 = sum(x*y), T2 = sum(x^2*y)

    // Compute sums iteratively
    for (int i = 0; i < m; ++i) {
        float xi = x[i];
        float yi = y[i];
        float xi2 = xi * xi;

        S[0] += 1;
        S[1] += xi;
        S[2] += xi2;
        S[3] += xi2 * xi;
        S[4] += xi2 * xi2;

        T[0] += yi;
        T[1] += xi * yi;
        T[2] += xi2 * yi;
    }

    // Form A^T A matrix and A^T b vector
    float ATA[3][3] = {
        {S[0], S[1], S[2]},
        {S[1], S[2], S[3]},
        {S[2], S[3], S[4]}};
    float ATb[3] = {T[0], T[1], T[2]};

    // Solve A^T A * x = A^T b
    solve_3x3(ATA, ATb, coefficients);
}

void random_index_subset(int* out, int k, int m) {
    for (int i = 0; i < k; i++) {
        bool is_unique = true;
        do {
            out[i] = rand() % m;
            is_unique = true;
            for (int j = 0; j < i - 1; j++) {
                if (out[j] == out[i]) {
                    is_unique = false;
                }
            }
        } while (is_unique);
    }
}

void fit_ransac(float* x, float* y, int m, float* coefficients) {
    constexpr int num_iterations = 10;
    constexpr int subset_size = 3;
    constexpr float inlier_threshold = 0.03;  // semis

    float best_ratio = 0;
    float best_coefficients[3];

    for (int i = 0; i < num_iterations; i++) {
        float sub_x[subset_size], sub_y[subset_size];
        int indices[subset_size];
        random_index_subset(indices, subset_size, m);

        for (int j = 0; j < subset_size; j++) {
            sub_x[j] = x[indices[j]];
            sub_y[j] = y[indices[j]];
        }

        fit_regression(sub_x, sub_y, subset_size, coefficients);

        // find score
        int inliers = 0;
        for (int j = 0; j < m; j++) {
            float a = coefficients[0];
            float b = coefficients[1];
            float c = coefficients[2];
            float y_est = a + x[j] * (b + x[j] * c);

            if (std::abs(y_est - y[j]) < inlier_threshold) {
                inliers++;
            }
        }

        float ratio = inliers / (float)m;
        if (ratio > best_ratio) {
            memcpy(best_coefficients, coefficients, 3);
            best_ratio = ratio;
        }
    }

    // set best
    memcpy(coefficients, best_coefficients, 3);

    debugprintf("ransac best_ratio: %.3f\n", best_ratio);
}
