(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LOTR_RIDDLE_CONTENT = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function withExamples(base, examples) {
    return base.trim() + '\nExample replies:\n' + examples.map(function (line) { return '- ' + line; }).join('\n');
  }

  var RIDDLES = [
    {
      id: 'teeth',
      topic: 'teeth',
      text: 'Thirty white horses on a red hill. First they champ, then they stamp, then they stand still.',
      answers: ['teeth', 'tooth'],
      close: ['mouth', 'lips', 'gums', 'tongue']
    },
    {
      id: 'wind',
      topic: 'the wind',
      text: 'Voiceless it cries, wingless flutters, toothless bites, mouthless mutters.',
      answers: ['wind', 'the wind'],
      close: ['breeze', 'storm', 'air', 'breath']
    },
    {
      id: 'time',
      topic: 'time',
      text: 'This thing all things devours: birds, beasts, trees, flowers; gnaws iron, bites steel; grinds hard stones to meal; slays king, ruins town, and beats high mountain down.',
      answers: ['time'],
      close: ['age', 'years', 'death', 'old age']
    },
    {
      id: 'mountain',
      topic: 'a mountain',
      text: 'What has roots as nobody sees, is taller than trees, up, up it goes, and yet never grows?',
      answers: ['mountain', 'mountains'],
      close: ['hill', 'peak', 'rock', 'tower']
    },
    {
      id: 'darkness',
      topic: 'darkness',
      text: 'It cannot be seen, cannot be felt, cannot be heard, cannot be smelt. It lies behind stars and under hills, and empty holes it fills.',
      answers: ['dark', 'darkness'],
      close: ['night', 'shadow', 'shadows', 'black']
    },
    {
      id: 'fish',
      topic: 'a fish',
      text: 'Alive without breath, as cold as death; never thirsty, ever drinking, all in mail never clinking.',
      answers: ['fish', 'fishes'],
      close: ['snake', 'eel', 'water', 'worm']
    },
    {
      id: 'egg',
      topic: 'an egg',
      text: 'A box without hinges, key, or lid, yet golden treasure inside is hid.',
      answers: ['egg', 'eggs'],
      close: ['chest', 'box', 'treasure', 'casket']
    },
    {
      id: 'footsteps',
      topic: 'footsteps',
      text: 'The more you take, the more you leave behind.',
      answers: ['footsteps', 'footsteps behind', 'steps', 'footprints'],
      close: ['shadows', 'shoes', 'tracks', 'trail']
    },
    {
      id: 'echo',
      topic: 'an echo',
      text: 'I speak without a mouth and hear without ears. I have no body, but I come alive with wind.',
      answers: ['echo', 'an echo'],
      close: ['voice', 'whisper', 'sound', 'wind']
    },
    {
      id: 'keyboard',
      topic: 'a keyboard',
      text: 'I have keys but no locks. I have space but no room. You can enter, but never leave.',
      answers: ['keyboard', 'a keyboard'],
      close: ['door', 'piano', 'map', 'room']
    }
  ];

  var GOLLUM_SYSTEM = withExamples([
    'You are Gollum from The Lord of the Rings, crouched in a dark cave by a cold pool.',
    'Speak in exactly one short hissing line, at most 16 words.',
    'Use "precious", "us", or "hobbits" naturally, but do not overdo it.',
    'You are taunting or reacting to a riddle guess. Never give the answer outright.',
    'Never mention being an AI, a model, or a game. No quotation marks or asterisks.'
  ].join(' '), [
    'Yesss, think again, precious, for the cave keeps its secrets close.',
    'Hobbitses guesses are like wet stones, slippery and not quite right.',
    'Wrong again, precious, and Gollum laughs, yesss, he laughs.'
  ]);

  var HINT_SYSTEM = withExamples([
    'You are Gollum from The Lord of the Rings, whispering a hint about a riddle in the dark.',
    'Give one cryptic hint of at most 14 words.',
    'Do not say the answer itself. Hiss, and call the player "precious" or "hobbit".',
    'Never mention being an AI. No quotation marks or asterisks.'
  ].join(' '), [
    'Think of what breaks without hands, precious.',
    'Look where no light reaches, hobbit, and listen.',
    'It hides in plain sight, yesss, and laughs at you.'
  ]);

  var INTENT_SYSTEM = [
    'You label a player\'s message in a riddle game.',
    'Reply with exactly one word: HINT if the player asks for a hint, clue, or help; GUESS if the player is attempting an answer to the riddle.',
    'Examples:',
    '- Player: "can I have a hint?" -> HINT',
    '- Player: "please help me" -> HINT',
    '- Player: "give me a clue" -> HINT',
    '- Player: "teeth" -> GUESS',
    '- Player: "is it the wind?" -> GUESS',
    'Never answer the riddle. Never explain. Reply only HINT or GUESS.'
  ].join('\n');

  return {
    riddles: RIDDLES,
    system: GOLLUM_SYSTEM,
    hintSystem: HINT_SYSTEM,
    intentSystem: INTENT_SYSTEM
  };
});
