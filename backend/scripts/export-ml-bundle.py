"""Export the pinned historical study without training or modifying upstream files.

uv run --python 3.13 --with tensorflow==2.21.0 --with scikit-learn==1.6.1 \
  --with joblib==1.6.0 --with pandas==2.2.3 python scripts/export-ml-bundle.py ML_REPO
Only load joblib files from the trusted, pinned repository.
"""
import argparse
import csv
import gzip
import hashlib
import io
import json
import subprocess
import zipfile
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import tensorflow as tf

COMMIT = '18713c01a55efdfad07a8de6d44392cd83d7bce2'
ROOT = Path(__file__).resolve().parents[1]


def read_archive(repo, archive, name):
    with zipfile.ZipFile(repo / archive) as z:
        return z.read(name)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('repository', type=Path)
    args = parser.parse_args()
    repo = args.repository
    head = subprocess.check_output(['git', '-C', str(repo), 'rev-parse', 'HEAD'], text=True).strip()
    if head != COMMIT:
        raise ValueError('Export requires the pinned study commit')
    specs = {
        'regression': ('models/final_construction_regression_model.zip', 'best_regression_model.keras', 'feature_preprocessor.joblib'),
        'classifier': ('models/Final_Construction_Classification_model.zip', 'final_overrun_classifier.keras', 'final_preprocessor.joblib'),
    }
    assets = ROOT / 'src/ml-artifacts'
    assets.mkdir(parents=True, exist_ok=True)
    tensors = []
    provenance = []
    preprocessors = {}
    models = {}
    layers = {}
    # Keras needs a path; keep extracted models in a temporary directory only.
    import tempfile
    with tempfile.TemporaryDirectory(prefix='cws-ml-export-') as scratch:
        for key, (archive, model_name, pre_name) in specs.items():
            model_bytes = read_archive(repo, archive, model_name)
            pre_bytes = read_archive(repo, archive, pre_name)
            model_path = Path(scratch) / (key + '.keras')
            model_path.write_bytes(model_bytes)
            model = tf.keras.models.load_model(model_path, compile=False)
            pre = joblib.load(io.BytesIO(pre_bytes))
            models[key], preprocessors[key] = model, pre
            for name, data in [(model_name, model_bytes), (pre_name, pre_bytes)]:
                provenance.append({'archive': archive, 'entry': name, 'sha256': hashlib.sha256(data).hexdigest()})
            exported = []
            for layer in model.layers:
                kind = layer.__class__.__name__
                if kind == 'Dropout':
                    continue
                if kind not in ('Dense', 'BatchNormalization', 'Activation'):
                    raise ValueError('Unsupported layer: ' + kind)
                weights = []
                for weight in layer.get_weights():
                    arr = np.asarray(weight, dtype='<f4')
                    offset = sum(len(x) for x in tensors) // 4
                    tensors.append(arr.tobytes())
                    weights.append({'offset': offset, 'length': arr.size, 'shape': list(arr.shape)})
                config = layer.get_config()
                exported.append({'kind': kind, 'name': layer.name, 'activation': config.get('activation'),
                                 'epsilon': config.get('epsilon'), 'weights': weights})
            layers[key] = exported

        pre = preprocessors['regression']
        other = preprocessors['classifier']
        if list(pre.get_feature_names_out()) != list(other.get_feature_names_out()):
            raise ValueError('Preprocessors differ')
        numeric = pre.named_transformers_['numeric'].named_steps
        categorical = pre.named_transformers_['category'].named_steps
        categories = [[v.item() if isinstance(v, np.generic) else v for v in c]
                      for c in categorical['encode'].categories_]
        preprocessing = {'numeric': list(pre.transformers_[0][2]), 'categorical': list(pre.transformers_[1][2]),
                         'median': numeric['impute'].statistics_.tolist(),
                         'mean': numeric['scale'].mean_.tolist(), 'scale': numeric['scale'].scale_.tolist(),
                         'mostFrequent': categorical['impute'].statistics_.tolist(), 'categories': categories}
        assert preprocessing['mean'][1] == 0 and categories[2] == [0]
        for step, attrs in [('impute', ['statistics_']), ('scale', ['mean_', 'scale_'])]:
            for attr in attrs:
                np.testing.assert_array_equal(getattr(numeric[step], attr), getattr(other.named_transformers_['numeric'].named_steps[step], attr))
        np.testing.assert_array_equal(pre.feature_names_in_, other.feature_names_in_)
        np.testing.assert_array_equal(categorical['impute'].statistics_, other.named_transformers_['category'].named_steps['impute'].statistics_)

        archive = 'results/construction_ml_feature_engineering.zip'
        xbytes = read_archive(repo, archive, 'X_test.npy')
        ybytes = read_archive(repo, archive, 'y_reg_test.npy')
        x = np.load(io.BytesIO(xbytes), allow_pickle=False)
        y_true = np.load(io.BytesIO(ybytes), allow_pickle=False).ravel()
        predictions_bytes = read_archive(repo, 'results/construction_ml_regression.zip', 'final_test_predictions.csv')
        predictions = list(csv.DictReader(io.StringIO(predictions_bytes.decode())))
        expected = np.array([float(r['predicted_duration']) for r in predictions])
        reg = np.maximum(models['regression'](x, training=False).numpy().ravel(), 0)
        clf = models['classifier'](x, training=False).numpy().ravel()
        np.testing.assert_allclose(reg, expected, atol=1e-4, rtol=1e-6)
        original_durations = x[:, 0] * preprocessing['scale'][0] + preprocessing['mean'][0]
        rounded_original = np.rint(original_durations).astype(int)
        np.testing.assert_allclose(original_durations, rounded_original, atol=1e-4)
        baseline_mae = float(np.mean(np.abs(y_true - original_durations)))
        model_mae = float(np.mean(np.abs(y_true - reg)))
        evaluated_range = {'min': int(rounded_original.min()), 'max': int(rounded_original.max())}
        provenance += [{'archive': archive, 'entry': 'X_test.npy', 'sha256': hashlib.sha256(xbytes).hexdigest()},
                       {'archive': archive, 'entry': 'y_reg_test.npy', 'sha256': hashlib.sha256(ybytes).hexdigest()},
                       {'archive': 'results/construction_ml_regression.zip', 'entry': 'final_test_predictions.csv', 'sha256': hashlib.sha256(predictions_bytes).hexdigest()}]
        historical = []
        for i, row in enumerate(x):
            indices = np.flatnonzero(row)
            historical.append({'id': str(i + 1), 'encodedInput': [[int(j), float(row[j])] for j in indices],
                               'duration': float(reg[i]), 'classifierScore': float(clf[i]),
                               'savedCsvDuration': float(expected[i])})
        # Independent raw examples exercise sklearn imputation and unseen-category handling.
        cases = []
        for duration in [1.0, 9.0, 27.0, 365.0, None]:
            for known in [True, False]:
                raw = {'original_duration': duration, 'concurrent_activity_count': 0,
                       'project_type': categories[0][0] if known else '__unknown__',
                       'uk_region': categories[1][0] if known else '__unknown__',
                       'gmm_topic': 0, 'task_type': categories[3][0] if known else -1}
                frame = pd.DataFrame([raw]).replace({None: np.nan})
                transformed = pre.transform(frame).astype('float32')
                a = models['regression'](transformed, training=False).numpy().ravel()[0]
                b = models['classifier'](transformed, training=False).numpy().ravel()[0]
                cases.append({'raw': raw, 'encodedInput': [[int(j), float(transformed[0, j])] for j in np.flatnonzero(transformed[0])],
                              'duration': float(max(a, 0)), 'classifierScore': float(b)})

    binary = b''.join(tensors)
    manifest = {'schemaVersion': 1, 'sourceCommit': COMMIT,
                'sourceRepository': 'https://github.com/PerfectDike/construction-activity-prediction-ml',
                'preprocessing': preprocessing, 'layers': layers, 'inputWidth': 17003,
                'tensorSha256': hashlib.sha256(binary).hexdigest(), 'sources': provenance,
                'evidence': {
                    'baselineMae': baseline_mae,
                    'modelMae': model_mae,
                    'evaluatedInputRange': evaluated_range,
                    'testRows': int(len(y_true)),
                    'sourceProjects': 297,
                    'modelCohortProjects': 10,
                    'modelCohortRows': 18664,
                    'unit': 'study-reported days'
                },
                'verification': {'reference': 'TensorFlow saved models, training=False', 'historicalRows': len(historical),
                                 'rawCases': len(cases), 'durationAbsoluteTolerance': 0.0001, 'scoreAbsoluteTolerance': 0.000001,
                                 'savedCsvMaxAbsoluteDifference': float(np.max(np.abs(reg - expected)))}}
    fixtures = {'historical': historical, 'rawCases': cases}
    manifest['fixtureSha256'] = hashlib.sha256(json.dumps(fixtures, ensure_ascii=True, separators=(',', ':')).encode()).hexdigest()
    for name, data in [('manifest.json', manifest), ('verification.json', fixtures)]:
        (assets / name).write_text(json.dumps(data, ensure_ascii=True, separators=(',', ':')), encoding='utf-8')
    (assets / 'tensors.bin.gz').write_bytes(gzip.compress(binary, mtime=0))
    print(json.dumps(manifest['verification'], indent=2))
    print('Tensor bytes:', len(binary), 'compressed:', (assets / 'tensors.bin.gz').stat().st_size)


if __name__ == '__main__':
    main()
