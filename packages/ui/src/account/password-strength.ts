import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import { adjacencyGraphs, dictionary as common } from '@zxcvbn-ts/language-common';
import { dictionary, translations } from '@zxcvbn-ts/language-en';

const estimator = new ZxcvbnFactory({ translations, graphs: adjacencyGraphs, dictionary: { ...common, ...dictionary } });
export function passwordStrength(password: string, accountNames: string[]) {
  return estimator.check(password, accountNames).score;
}
