import { runInterface } from '@ew/ui/interface-kit';
import './styles.css';
import { Listing } from './listing';
import manifest from './manifest';

runInterface(manifest, Listing);
